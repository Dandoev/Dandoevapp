// ============================================================
// Payment Settlement — apply a successful Paystack charge exactly once
//
// Used by both the webhook worker and /api/payments/verify, so a payment is
// applied whichever arrives first, and never twice.
// ============================================================
import prisma from './prisma';
import logger from './logger';
import { creditLockedSavings, creditMainWallet } from './wallet';
import { savingsPerRepayment } from './loan-engine';
import { naira, Notice, pushNotices, saveNotice } from './customer-notice';
import type { TxClient } from './prisma-types';

/** Compulsory savings credited per paid repayment: the loan's savings per day × days between payments. */
async function savingsForRepayment(tx: TxClient, repaymentId: string): Promise<number> {
  const r = await tx.repayment.findUnique({
    where: { id: repaymentId },
    select: { loanRelation: { select: { savingsPerDay: true, repaymentIntervalDays: true } } },
  });
  return r?.loanRelation ? savingsPerRepayment(r.loanRelation) : 0;
}

export type SettleResult =
  | { applied: true; kind: 'repayment' | 'order' | 'wallet_topup' | 'transfer' }
  | { applied: false; reason: string };

interface PaystackCharge {
  reference: string;
  status: string;
  amount: number; // kobo
  channel?: string;
  paid_at?: string;
  metadata?: Record<string, unknown> | string | null;
  customer?: { email?: string; customer_code?: string };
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

    if (meta.purpose === 'wallet_topup') {
      await creditMainWallet(tx, transaction.userId, amount, transaction.id, 'Wallet top-up (card)');
      await saveNotice(tx, topUpNotice(transaction.userId, amount, 'card'), outbox);
      log.info({ amount }, 'Wallet topped up');
      return { applied: true, kind: 'wallet_topup' } as SettleResult;
    }

    if (transaction.repaymentId) {
      await applyRepayment(tx, transaction.repaymentId, transaction.userId, amount, charge.reference);
      const savings = await savingsForRepayment(tx, transaction.repaymentId);
      if (savings > 0) await creditLockedSavings(tx, transaction.userId, savings, transaction.id, 'Compulsory Savings allocation from Repayment');
      await saveNotice(tx, {
        userId: transaction.userId,
        type: 'payment_received',
        title: 'Payment received',
        message: `${naira(amount)} was paid towards your plan. Thank you.`,
      }, outbox);
      log.info({ repaymentId: transaction.repaymentId }, 'Repayment paid');
      return { applied: true, kind: 'repayment' } as SettleResult;
    }

    if (transaction.orderId) {
      const order = await tx.order.findUnique({ where: { id: transaction.orderId }, select: { totalAmount: true } });
      // Paid less than the order costs (bike + delivery): keep the money safe in their wallet.
      if (order && amount + 0.009 < Number(order.totalAmount)) {
        await creditMainWallet(tx, transaction.userId, amount, transaction.id, 'Order payment short of the total (refunded to wallet)');
        await saveNotice(tx, {
          userId: transaction.userId,
          type: 'order_payment_short',
          title: "Your payment didn't cover the order",
          message: `We received ${naira(amount)}, but the order costs ${naira(Number(order.totalAmount))}. We've put the ${naira(amount)} in your wallet.`,
        }, outbox);
        log.warn({ orderId: transaction.orderId, paid: amount, total: Number(order.totalAmount) }, 'Order underpaid: credited to wallet');
        return { applied: true, kind: 'wallet_topup' } as SettleResult;
      }
      const confirmed = await tx.order.updateMany({ where: { id: transaction.orderId, status: 'pending' }, data: { status: 'confirmed' } });
      if (confirmed.count > 0) {
        await saveNotice(tx, {
          userId: transaction.userId,
          type: 'order_confirmed',
          title: 'Order confirmed',
          message: `We've received your ${naira(amount)} payment and confirmed your order. We'll let you know when your bike is ready for handover.`,
        }, outbox);
      }
      log.info({ orderId: transaction.orderId }, 'Order confirmed');
      return { applied: true, kind: 'order' } as SettleResult;
    }

    return { applied: false, reason: 'nothing linked to transaction' } as SettleResult;
  });

  pushNotices(outbox); // only after the transaction committed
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
        metadata: { purpose: 'wallet_topup', channel: 'bank_transfer' },
      },
    });
    await creditMainWallet(tx, user.id, amount, record.id, 'Wallet top-up (bank transfer)');
    await saveNotice(tx, topUpNotice(user.id, amount, 'bank transfer'), outbox);
    return { applied: true, kind: 'transfer' } as SettleResult;
  });

  pushNotices(outbox);
  return result;
}

/** "Money received" — shown in Activity and pushed to the phone when money lands in the wallet. */
function topUpNotice(userId: string, amount: number, via: string): Notice {
  return { userId, type: 'wallet_topup', title: 'Money received', message: `${naira(amount)} by ${via} was added to your wallet.` };
}
