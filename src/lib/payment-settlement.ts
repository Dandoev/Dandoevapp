// ============================================================
// Payment Settlement — apply a successful Paystack charge exactly once
//
// Used by both the webhook worker and /api/payments/verify, so a payment is
// applied whichever arrives first, and never twice.
// ============================================================
import crypto from 'crypto';
import prisma from './prisma';
import logger from './logger';
import { creditLockedSavings, creditMainWallet } from './wallet';
import { postLedgerEntries } from './ledger';
import { feeFor } from './fees';
import { savingsPerRepayment } from './loan-engine';
import { naira, Notice, pushNotices, saveNotice } from './customer-notice';
import type { TxClient } from './prisma-types';
import { OutOfStockError, reserveBikeStock } from './inventory';
import { CUSTOMER_CANCELLED_NOTE, EXPIRED_NOTE } from './order-expiry';
import { payerFromCharge } from './admin-money';
import { collectFromWallet } from './wallet-collect';
import { restoreCaughtUpPlans } from './plan-recovery';

/** Compulsory savings credited per paid repayment: the loan's savings per day × days between payments. */
async function savingsForRepayment(tx: TxClient, repaymentId: string): Promise<number> {
  const r = await tx.repayment.findUnique({
    where: { id: repaymentId },
    select: { loanRelation: { select: { savingsPerDay: true, repaymentIntervalDays: true, repaymentDayOfWeek: true } } },
  });
  return r?.loanRelation ? savingsPerRepayment(r.loanRelation) : 0;
}

export type SettleResult =
  | { applied: true; kind: 'repayment' | 'order' | 'wallet_topup' | 'transfer' | 'savings' }
  | { applied: false; reason: string };

interface PaystackCharge {
  reference: string;
  status: string;
  amount: number; // kobo
  channel?: string;
  paid_at?: string;
  metadata?: Record<string, unknown> | string | null;
  customer?: { email?: string; customer_code?: string };
  fees?: number | null; // kobo, what Paystack kept
  authorization?: Record<string, unknown> | null; // card, or the sender of a bank transfer
}

/**
 * Apply a successful charge. Safe to call more than once for the same
 * reference: the transaction row is claimed atomically, so only the first
 * call changes balances.
 */
export async function settleSuccessfulCharge(charge: PaystackCharge): Promise<SettleResult> {
  if (charge.status !== 'success') return { applied: false, reason: `status ${charge.status}` };

  const amount = charge.amount / 100;
  const log = logger.child({ service: 'payment-settlement', reference: charge.reference });

  const transaction = await prisma.paymentTransaction.findFirst({
    where: { OR: [{ providerRef: charge.reference }, { id: charge.reference }] },
  });

  // A bank transfer into a customer's dedicated account has no transaction of ours.
  if (!transaction) {
    if (charge.channel === 'dedicated_nuban' && charge.customer?.email) {
      return settleDedicatedTransfer(charge, amount);
    }
    log.warn('No local transaction for charge');
    return { applied: false, reason: 'transaction not found' };
  }

  const outbox: Notice[] = [];
  const result = await prisma.$transaction(async (tx) => {
    // Claim the row: only one caller can move it to success.
    const claimed = await tx.paymentTransaction.updateMany({
      where: { id: transaction.id, status: { notIn: ['success', 'reversed'] } },
      data: { status: 'success' },
    });
    if (claimed.count === 0) return { applied: false, reason: 'already settled' } as SettleResult;

    const meta = (transaction.metadata ?? {}) as Record<string, unknown>;
    // Keep who paid and Paystack's fee with the payment, for the admin's money breakdown.
    if (transaction.provider === 'paystack' && (charge.authorization || typeof charge.fees === 'number')) {
      await tx.paymentTransaction.update({ where: { id: transaction.id }, data: { metadata: { ...meta, ...payerFromCharge(charge) } } });
    }

    if (meta.purpose === 'wallet_topup') {
      // The customer paid the transaction charge on top: the wallet gets what they asked for.
      const fee = Math.max(0, Math.min(Number(meta.fee) || 0, amount));
      const toWallet = Math.round((amount - fee) * 100) / 100;
      await creditMainWallet(tx, transaction.userId, toWallet, transaction.id, 'Wallet top-up (card)');
      if (fee > 0) await bookTransactionCharge(tx, fee, transaction.id, 'Transaction charge: card top-up');
      await saveNotice(tx, topUpNotice(transaction.userId, toWallet, 'card', fee), outbox);
      log.info({ amount }, 'Wallet topped up');
      return { applied: true, kind: 'wallet_topup' } as SettleResult;
    }

    if (meta.purpose === 'savings_contribution' && typeof meta.goalId === 'string' && typeof meta.contributionRef === 'string') {
      // A savings plan paid from the bank by direct debit (lib/savings-goals.ts).
      const serviceCharge = Math.max(0, Math.min(Number(meta.serviceCharge) || 0, amount));
      const toSavings = Math.round((amount - serviceCharge) * 100) / 100;
      const reference = meta.contributionRef;
      const [contribution, goal] = await Promise.all([
        tx.savingsContribution.findUnique({ where: { reference } }),
        tx.savingsGoal.findUnique({ where: { id: meta.goalId }, select: { id: true, status: true } }),
      ]);
      // Claim the contribution: still waiting, or marked owed/missed because the bank was slow to answer.
      // The wallet may have paid some of it since the debit started: only the rest goes in the plan.
      const wasUnpaid = contribution?.status === 'missed' || contribution?.status === 'owed';
      const intoPlan = Math.min(toSavings, Number(contribution?.amount ?? 0));
      const claimed = contribution && goal && ['active', 'stopped'].includes(goal.status)
        ? await tx.savingsContribution.updateMany({ where: { reference, status: wasUnpaid ? contribution.status : 'pending', amount: contribution.amount }, data: { status: 'collected', amount: intoPlan, ...(contribution.status === 'owed' ? { createdAt: new Date() } : {}) } })
        : { count: 0 };
      if (claimed.count === 1) {
        await postLedgerEntries(tx, [
          { account: 'platform_cash:paystack', debit: intoPlan, credit: 0, reference: transaction.id, details: 'Savings plan contribution (bank)' },
          { account: `savings_goal:${goal!.id}`, debit: 0, credit: intoPlan, reference: transaction.id, details: 'Savings plan contribution (bank)' },
        ], crypto.randomUUID());
        await tx.savingsGoal.update({
          where: { id: goal!.id },
          data: { savedAmount: { increment: intoPlan }, ...(wasUnpaid ? { missedCount: { decrement: 1 } } : {}) },
        });
        const extra = Math.round((toSavings - intoPlan) * 100) / 100;
        if (extra > 0) await creditMainWallet(tx, transaction.userId, extra, transaction.id, 'Savings debit from your bank: put in the wallet');
      } else {
        // Already saved another way (the wallet stood in), or the plan has ended: never lose it.
        await creditMainWallet(tx, transaction.userId, toSavings, transaction.id, 'Savings debit from your bank: put in the wallet');
        await saveNotice(tx, {
          userId: transaction.userId, type: 'wallet_topup', title: 'Money received',
          message: `${naira(toSavings)} taken from your bank for your savings plan was put in your wallet, because that saving had already been made.`,
        }, outbox);
      }
      if (serviceCharge > 0) await bookTransactionCharge(tx, serviceCharge, transaction.id, 'Service charge: savings direct debit');
      log.info({ goalId: meta.goalId, toSavings, serviceCharge, intoPlan: claimed.count === 1 }, 'Savings debit settled');
      return { applied: true, kind: claimed.count === 1 ? 'savings' : 'wallet_topup' } as SettleResult;
    }

    if (transaction.repaymentId) {
      // A direct debit carries DandoEv's service charge on top: it is income, not repayment.
      const serviceCharge = Math.max(0, Math.min(Number(meta.serviceCharge) || 0, amount));
      const toRepayment = Math.round((amount - serviceCharge) * 100) / 100;
      await applyRepayment(tx, transaction.repaymentId, transaction.userId, toRepayment, charge.reference);
      if (serviceCharge > 0) await bookTransactionCharge(tx, serviceCharge, transaction.id, 'Service charge: direct debit');
      const savings = await savingsForRepayment(tx, transaction.repaymentId);
      if (savings > 0) await creditLockedSavings(tx, transaction.userId, savings, transaction.id, 'Compulsory Savings allocation from Repayment');
      await saveNotice(tx, {
        userId: transaction.userId,
        type: 'payment_received',
        title: 'Payment received',
        message: serviceCharge > 0
          ? `${naira(toRepayment)} was paid towards your plan from your bank (plus the ${naira(serviceCharge)} direct-debit charge). Thank you.`
          : `${naira(amount)} was paid towards your plan. Thank you.`,
      }, outbox);
      log.info({ repaymentId: transaction.repaymentId, serviceCharge }, 'Repayment paid');
      return { applied: true, kind: 'repayment' } as SettleResult;
    }

    const metaOrderIds = Array.isArray(meta.orderIds)
      ? meta.orderIds.filter((id): id is string => typeof id === 'string')
      : [];
    const orderIds = metaOrderIds.length > 0 ? metaOrderIds : transaction.orderId ? [transaction.orderId] : [];

    if (orderIds.length > 0) {
      const orders = await tx.order.findMany({
        where: { id: { in: orderIds } },
        select: { id: true, totalAmount: true },
      });
      const expectedTotal = orders.reduce((sum, o) => sum + Number(o.totalAmount), 0);
      // Paid less than the combined order total (bikes + delivery): keep the money safe in their wallet.
      if (orders.length > 0 && amount + 0.009 < expectedTotal) {
        await creditMainWallet(tx, transaction.userId, amount, transaction.id, 'Order payment short of the total (refunded to wallet)');
        await saveNotice(tx, {
          userId: transaction.userId,
          type: 'order_payment_short',
          title: "Your payment didn't cover the order",
          message: `We received ${naira(amount)}, but the order total is ${naira(expectedTotal)}. We've put the ${naira(amount)} in your wallet.`,
        }, outbox);
        log.warn({ orderIds, paid: amount, total: expectedTotal }, 'Order underpaid: credited to wallet');
        return { applied: true, kind: 'wallet_topup' } as SettleResult;
      }
      const confirmed = await tx.order.updateMany({ where: { id: { in: orderIds }, status: 'pending' }, data: { status: 'confirmed' } });

      // Paid after the order's hold time ran out (its bikes went back on sale): take the bikes
      // again if there are enough, otherwise put that order's money in the customer's wallet.
      const late = await tx.order.findMany({
        where: { id: { in: orderIds }, status: 'cancelled', notes: EXPIRED_NOTE },
        select: { id: true, bikeId: true, quantity: true, totalAmount: true, bike: { select: { name: true } } },
      });
      for (const o of late) {
        try {
          await reserveBikeStock(tx, o.bikeId, o.quantity);
          await tx.order.update({ where: { id: o.id }, data: { status: 'confirmed', notes: 'Paid after the hold time ran out; bikes reserved again.' } });
          confirmed.count += 1;
        } catch (error) {
          if (!(error instanceof OutOfStockError)) throw error;
          await tx.order.update({ where: { id: o.id }, data: { notes: `${EXPIRED_NOTE} Paid later, but sold out: ${naira(Number(o.totalAmount))} put in the wallet.` } });
          await creditMainWallet(tx, transaction.userId, Number(o.totalAmount), transaction.id, 'Order paid after it expired (sold out): refunded to wallet');
          await saveNotice(tx, {
            userId: transaction.userId,
            type: 'order_payment_refunded',
            title: 'Bike sold out: money in your wallet',
            message: `Your payment for the ${o.bike.name} arrived after the order had expired, and it has since sold out. We've put ${naira(Number(o.totalAmount))} in your wallet.`,
          }, outbox);
          log.warn({ orderId: o.id }, 'Late payment for an expired, sold-out order: credited to wallet');
        }
      }
      // Paid for an order the customer had already cancelled (e.g. a transfer that arrived late):
      // the money goes to their wallet, never lost.
      const cancelledByThem = await tx.order.findMany({
        where: { id: { in: orderIds }, status: 'cancelled', notes: CUSTOMER_CANCELLED_NOTE },
        select: { id: true, totalAmount: true, bike: { select: { name: true } } },
      });
      for (const o of cancelledByThem) {
        await tx.order.update({ where: { id: o.id }, data: { notes: `${CUSTOMER_CANCELLED_NOTE} Paid later: ${naira(Number(o.totalAmount))} put in the wallet.` } });
        await creditMainWallet(tx, transaction.userId, Number(o.totalAmount), transaction.id, 'Payment for a cancelled order: put in the wallet');
        await saveNotice(tx, {
          userId: transaction.userId,
          type: 'order_payment_refunded',
          title: 'Payment for a cancelled order',
          message: `A payment for the ${o.bike.name} order you cancelled came through. We've put ${naira(Number(o.totalAmount))} in your wallet: you can use it or withdraw it.`,
        }, outbox);
        log.warn({ orderId: o.id }, 'Payment for a customer-cancelled order: credited to wallet');
      }
      if (confirmed.count > 0) {
        await saveNotice(tx, {
          userId: transaction.userId,
          type: 'order_confirmed',
          title: orderIds.length > 1 ? 'Orders confirmed' : 'Order confirmed',
          message: orderIds.length > 1
            ? `We've received your ${naira(amount)} payment and confirmed all ${confirmed.count} items in your order.`
            : `We've received your ${naira(amount)} payment and confirmed your order. We'll let you know when your bike is ready for handover.`,
        }, outbox);
      }
      log.info({ orderIds, confirmed: confirmed.count }, 'Order(s) confirmed');
      return { applied: true, kind: 'order' } as SettleResult;
    }

    return { applied: false, reason: 'nothing linked to transaction' } as SettleResult;
  });

  pushNotices(outbox); // only after the transaction committed
  // Money landed in the wallet: pay what's due from it now (and the instalment "Pay now" was for).
  if (result.applied && result.kind === 'wallet_topup') {
    const payFor = (transaction.metadata as Record<string, unknown> | null)?.payFor;
    await collectFromWallet(transaction.userId, { alsoPay: typeof payFor === 'string' ? payFor : null });
  }
  // An instalment paid straight from the bank or card may have been the last overdue one.
  if (result.applied && result.kind === 'repayment') await restoreCaughtUpPlans(transaction.userId);
  return result;
}

/**
 * Mark an instalment paid. If the customer paid more than one instalment's
 * worth (e.g. a late fee on top), the surplus goes to their wallet. When the
 * last instalment is paid the loan is completed.
 */
async function applyRepayment(tx: TxClient, repaymentId: string, userId: string, amount: number, reference: string) {
  const repayment = await tx.repayment.findUnique({ where: { id: repaymentId } });
  if (!repayment) throw new Error(`Repayment ${repaymentId} not found`);

  const owed = Number(repayment.amount) + Number(repayment.lateFee) - Number(repayment.amountPaid);
  const applied = Math.min(amount, Math.max(owed, 0));
  const fullyPaid = applied >= owed;

  await tx.repayment.update({
    where: { id: repaymentId },
    data: {
      amountPaid: { increment: applied },
      status: fullyPaid ? 'paid' : 'partial',
      paidDate: fullyPaid ? new Date() : undefined,
      paymentReference: reference,
    },
  });

  const surplus = Math.round((amount - applied) * 100) / 100;
  if (surplus > 0) {
    await creditMainWallet(tx, userId, surplus, reference, 'Overpayment on instalment');
  }

  if (fullyPaid) {
    const unpaid = await tx.repayment.count({
      where: { loanId: repayment.loanId, status: { not: 'paid' } },
    });
    if (unpaid === 0) {
      await tx.loan.update({ where: { id: repayment.loanId }, data: { status: 'completed', completedAt: new Date() } });
    }
  }
}

async function settleDedicatedTransfer(charge: PaystackCharge, amount: number): Promise<SettleResult> {
  const user = await prisma.user.findUnique({ where: { email: charge.customer!.email! }, select: { id: true } });
  if (!user) return { applied: false, reason: 'no user for transfer' };

  const outbox: Notice[] = [];
  const result = await prisma.$transaction(async (tx) => {
    // The reference is unique per transfer; recording it first makes this idempotent.
    const existing = await tx.paymentTransaction.findFirst({ where: { providerRef: charge.reference } });
    if (existing) return { applied: false, reason: 'already settled' } as SettleResult;

    const record = await tx.paymentTransaction.create({
      data: {
        userId: user.id,
        provider: 'paystack',
        providerRef: charge.reference,
        amount,
        status: 'success',
        metadata: { purpose: 'wallet_topup', channel: 'bank_transfer', ...payerFromCharge(charge) },
      },
    });
    // Transaction charge comes off what arrived; the wallet gets the rest.
    const fee = Math.min((await feeFor('transfer_in', amount)).charge, amount);
    const toWallet = Math.round((amount - fee) * 100) / 100;
    await tx.paymentTransaction.update({ where: { id: record.id }, data: { metadata: { purpose: 'wallet_topup', channel: 'bank_transfer', ...payerFromCharge(charge), fee, walletAmount: toWallet } } });
    await creditMainWallet(tx, user.id, toWallet, record.id, 'Wallet top-up (bank transfer)');
    if (fee > 0) await bookTransactionCharge(tx, fee, record.id, 'Transaction charge: bank transfer top-up');
    await saveNotice(tx, topUpNotice(user.id, toWallet, 'bank transfer', fee), outbox);
    return { applied: true, kind: 'transfer' } as SettleResult;
  });

  pushNotices(outbox);
  if (result.applied) await collectFromWallet(user.id);
  return result;
}

/** "Money received" — shown in Activity and pushed to the phone when money lands in the wallet. */
function topUpNotice(userId: string, amount: number, via: string, fee = 0): Notice {
  if (fee <= 0) return { userId, type: 'wallet_topup', title: 'Money received', message: `${naira(amount)} by ${via} was added to your wallet.` };
  // A bank transfer's charge comes off what arrived; a card's was paid on top. Either way, spell it out.
  const message = via === 'bank transfer'
    ? `${naira(amount + fee)} arrived by bank transfer: ${naira(fee)} transaction charge, ${naira(amount)} added to your wallet.`
    : `${naira(amount)} by ${via} was added to your wallet (you paid a ${naira(fee)} transaction charge on top).`;
  return { userId, type: 'wallet_topup', title: 'Money received', message };
}

/** DandoEv's transaction charge: kept from money that came in through Paystack. */
async function bookTransactionCharge(tx: TxClient, fee: number, reference: string, details: string) {
  await postLedgerEntries(tx, [
    { account: 'platform_cash:paystack', debit: fee, credit: 0, reference, details },
    { account: 'revenue:transaction_fees', debit: 0, credit: fee, reference, details },
  ], crypto.randomUUID());
}
