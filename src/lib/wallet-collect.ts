// ============================================================
// Pay instalments from the wallet straight away (no waiting for the nightly run):
//  - right after the rider picks up the bike (the first payment is due that day),
//  - whenever money lands in the wallet (card top-up, bank transfer, "Pay now").
// Only the wallet is used here. The daily collection run still tries the direct debit and
// the saved card for anything the wallet can't cover.
// ============================================================
import prisma from './prisma';
import logger from './logger';
import { creditLockedSavings, debitWalletForRepayment } from './wallet';
import { savingsPerRepayment } from './loan-engine';
import { enqueueNotification } from './queue';
import { naira } from './customer-notice';
import type { TxClient } from './prisma-types';

const OPEN = ['upcoming', 'failed', 'partial', 'overdue'] as const;

/** End of today in Lagos (UTC+1), so "due today" means the customer's today. */
function endOfLagosToday(now = new Date()): Date {
  const lagos = new Date(now.getTime() + 3600_000);
  lagos.setUTCHours(23, 59, 59, 999);
  return new Date(lagos.getTime() - 3600_000);
}

/** Mark it paid in full and move its compulsory savings to locked savings. False if someone else already did. */
async function markPaid(tx: TxClient, r: { id: string; userId: string; loanId: string; loanRelation: Parameters<typeof savingsPerRepayment>[0] }, amount: number, reference: string) {
  const claimed = await tx.repayment.updateMany({
    where: { id: r.id, status: { not: 'paid' } },
    data: { status: 'paid', paidDate: new Date(), amountPaid: { increment: amount }, paymentReference: reference },
  });
  if (claimed.count === 0) return false;
  const savings = savingsPerRepayment(r.loanRelation);
  if (savings > 0) await creditLockedSavings(tx, r.userId, savings, reference, 'Compulsory Savings allocation from Repayment (wallet)');
  const unpaid = await tx.repayment.count({ where: { loanId: r.loanId, status: { not: 'paid' } } });
  if (unpaid === 0) await tx.loan.update({ where: { id: r.loanId }, data: { status: 'completed', completedAt: new Date() } });
  return true;
}

/**
 * Pay what's due (today and overdue, oldest first) from the customer's wallet, as far as the
 * balance goes. `alsoPay`: an instalment the customer chose to pay now even if it isn't due yet.
 * Never throws; returns what was paid.
 */
export async function collectFromWallet(userId: string, opts: { alsoPay?: string | null } = {}): Promise<{ paid: number; count: number }> {
  const log = logger.child({ service: 'wallet-collect', userId });
  let paid = 0;
  let count = 0;
  try {
    const due = await prisma.repayment.findMany({
      where: {
        userId,
        status: { in: [...OPEN] },
        loanRelation: { disbursedAt: { not: null }, status: { in: ['active', 'defaulted'] } },
        OR: [{ dueDate: { lte: endOfLagosToday() } }, ...(opts.alsoPay ? [{ id: opts.alsoPay }] : [])],
      },
      orderBy: [{ dueDate: 'asc' }, { installmentNumber: 'asc' }],
      include: { loanRelation: { select: { savingsPerDay: true, repaymentIntervalDays: true, repaymentDayOfWeek: true } } },
    });

    for (const r of due) {
      const amount = Math.round((Number(r.amount) + Number(r.lateFee) - Number(r.amountPaid)) * 100) / 100;
      if (amount <= 0) continue;
      const wallet = await prisma.wallet.findUnique({ where: { userId }, select: { mainBalance: true } });
      if (!wallet || Number(wallet.mainBalance) < amount) break; // oldest first: stop at the first one the wallet can't cover
      const reference = `WAL-${r.id}-${Date.now()}`;
      const ok = await prisma.$transaction(async (tx) => {
        const done = await markPaid(tx, r, amount, reference);
        if (!done) return false; // already paid by another route: take nothing
        await debitWalletForRepayment(tx, userId, amount, r.id, `Loan Repayment #${r.installmentNumber} (Wallet)`);
        return true;
      }).catch((e) => { log.warn({ error: (e as Error).message, repaymentId: r.id }, 'Wallet payment failed'); return false; });
      if (!ok) continue;
      paid += amount;
      count++;
    }

    if (count > 0) {
      await enqueueNotification({
        userId,
        type: 'payment_success',
        title: 'Payment received',
        message: count === 1
          ? `${naira(paid)} was taken from your wallet for your plan payment. Thank you.`
          : `${naira(paid)} was taken from your wallet for ${count} plan payments. Thank you.`,
        channels: ['push'],
      }).catch(() => null);
      log.info({ paid, count }, 'Paid from wallet');
    }
  } catch (error) {
    log.warn({ error: (error as Error).message }, 'Wallet collection skipped');
  }
  return { paid, count };
}
