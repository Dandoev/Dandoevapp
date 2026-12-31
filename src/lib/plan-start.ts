import prisma from './prisma';
import logger from './logger';
import { enqueueNotification } from './queue';
import { repaymentDueDates } from './loan-terms';
import { generateSchedule } from './loan-engine';
import { type TxClient } from './prisma-types';
import { naira } from './customer-notice';
import { collectFromWallet } from './wallet-collect';

/**
 * Repayments start the day the customer receives their bike: the first payment is due that
 * day and the rest follow every interval (weekly by default) from there.
 *
 * A schedule is created at approval so the customer can see their payments, but its dates
 * are provisional. Collection, reminders and overdue checks skip a loan until this runs and
 * sets disbursedAt.
 *
 * Called when the customer confirms delivery, when staff hand the bike over in person
 * (BNPL sale receipt without home delivery), or by staff with "Mark bike received".
 * Runs once per loan: later calls do nothing.
 */
/** Transaction limits for anything that starts a plan (long daily plans have hundreds of payments). */
export const PLAN_START_TX = { maxWait: 10_000, timeout: 30_000 };

export async function startRepayments(tx: TxClient, loanId: string, receivedAt: Date = new Date()) {
  const loan = await tx.loan.findUnique({
    where: { id: loanId },
    include: { repayments: { orderBy: { installmentNumber: 'asc' } } },
  });
  if (!loan || loan.disbursedAt) return null;
  if (loan.status !== 'approved' && loan.status !== 'active') return null;

  // Normally made at approval; older or hand-edited loans may have none.
  if (loan.repayments.length === 0) await generateSchedule(tx, loan, receivedAt);
  const repayments = loan.repayments.length
    ? loan.repayments
    : await tx.repayment.findMany({ where: { loanId }, orderBy: { installmentNumber: 'asc' } });

  // Start of the day of receipt, so "due today" covers the whole day.
  const start = new Date(receivedAt);
  start.setHours(0, 0, 0, 0);
  const dates = repaymentDueDates(start, repayments.length, loan.repaymentIntervalDays, loan.repaymentIntervalDays === 1 ? loan.repaymentDayOfWeek : null, true);

  // Anything already paid (early payments) keeps its record; only the dates move. One
  // statement for all of them: a daily plan has 300+ payments, and one update each was too
  // slow for the transaction (the rider's "Yes, I've got this bike" failed).
  const ids: string[] = [];
  const dues: string[] = [];
  repayments.forEach((r, i) => {
    if (dates[i] && r.dueDate.getTime() !== dates[i].getTime()) { ids.push(r.id); dues.push(dates[i].toISOString()); }
  });
  if (ids.length) {
    await tx.$executeRaw`
      UPDATE "repayments" AS r
      SET "dueDate" = (v.due::timestamptz AT TIME ZONE 'UTC')
      FROM unnest(${ids}::text[], ${dues}::text[]) AS v(id, due)
      WHERE r."id" = v.id`;
  }

  await tx.loan.update({ where: { id: loanId }, data: { disbursedAt: receivedAt, status: 'active' } });

  return {
    loanId,
    userId: loan.userId,
    firstDueDate: dates[0] ?? null,
    firstAmount: repayments[0] ? Number(repayments[0].amount) - Number(repayments[0].amountPaid) : 0,
    intervalDays: loan.repaymentIntervalDays,
  };
}

/** Tell the customer their plan has started. Never throws. */
export async function notifyPlanStarted(started: Awaited<ReturnType<typeof startRepayments>>) {
  if (!started) return;
  // Picked up today: that is the invoice's date, so the rider's copy can go out.
  const { invoiceAtPickup } = await import('./invoices');
  void invoiceAtPickup(started.loanId);
  // The first payment is due today: take it from the wallet now if the money is there.
  const fromWallet = await collectFromWallet(started.userId);
  if (fromWallet.count > 0) {
    const every0 = started.intervalDays === 1 ? 'every day' : started.intervalDays === 7 ? 'every week' : started.intervalDays === 30 ? 'every month' : `every ${started.intervalDays} days`;
    await enqueueNotification({
      userId: started.userId,
      type: 'plan_started',
      title: 'Your payment plan has started',
      message: `Enjoy your new bike. Your first payment of ${naira(fromWallet.paid)} was taken from your wallet. The next ones are due ${every0}; keep money in your wallet so they're paid on time. Your invoice is ready in Profile → My invoices.`,
      channels: ['push'],
    }).catch((error) => logger.warn({ error: error.message }, 'Could not queue plan-started notice'));
    return;
  }
  const every = started.intervalDays === 1 ? 'every day' : started.intervalDays === 7 ? 'every week' : started.intervalDays === 30 ? 'every month' : `every ${started.intervalDays} days`;
  const first = started.firstAmount > 0
    ? `Your first payment of ${naira(started.firstAmount)} is due today, then ${every} from today.`
    : `Your payments are due ${every} from today.`;
  await enqueueNotification({
    userId: started.userId,
    type: 'plan_started',
    title: 'Your payment plan has started',
    message: `Enjoy your new bike. ${first} Keep money in your wallet or bank account so it can be collected. Your invoice is ready in Profile → My invoices.`,
    channels: ['push'],
  }).catch((error) => logger.warn({ error: error.message }, 'Could not queue plan-started notice'));
}

/** startRepayments in its own transaction, then the notice. For callers outside one. */
export async function startRepaymentsNow(loanId: string, receivedAt: Date = new Date()) {
  const started = await prisma.$transaction((tx: TxClient) => startRepayments(tx, loanId, receivedAt), PLAN_START_TX);
  await notifyPlanStarted(started);
  return started;
}
