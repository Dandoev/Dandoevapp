// Savings plans customers start themselves, with or without a bike plan.
//
//   start:   choose how often (daily / weekly / monthly / every N days), how much each time and
//            the date the money is released. The interest rate (Admin → Loan Settings → savings
//            plans, % per month) is fixed for that plan when it starts.
//   each due day (the daily run, and straight away when it starts): the amount moves from the
//            main wallet into the plan. Bonus money from DandoEV can't be saved. Not enough in the
//            wallet: that contribution is missed (the customer is told) and the next one is tried.
//   release date: everything saved goes back to the main wallet with the interest:
//            each contribution × monthly rate × days it was saved ÷ 30.
//   once started a plan can't be stopped: it runs until its release date.
//
// Ledger: wallet_main:<user> ↔ savings_goal:<goal>; interest from expense:savings_interest.
// Separate from wallets.lockedSaving (a bike plan's compulsory savings).
import crypto from 'crypto';
import prisma from './prisma';
import logger from './logger';
import { postLedgerEntries } from './ledger';
import { ensureWallet, withdrawableBalance } from './wallet';
import { getLoanTerms } from './loan-settings';
import { enqueueNotification } from './queue';
import { naira } from './customer-notice';

export type GoalFrequency = 'daily' | 'weekly' | 'monthly' | 'custom';
const INTERVAL: Record<Exclude<GoalFrequency, 'custom'>, number> = { daily: 1, weekly: 7, monthly: 30 };
const DAY = 86_400_000;
export const MIN_CONTRIBUTION = 100;
export const MAX_ACTIVE_GOALS = 3;
const MIN_DAYS = 30;
const MAX_DAYS = 3 * 365;

export class SavingsGoalError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

/** Rates and suggested amounts customers can choose from (Admin → Loan Settings). */
export async function savingsOptions() {
  const plans = (await getLoanTerms()).savingsPlans;
  return {
    daily: { intervalDays: 1, ...plans!.daily },
    weekly: { intervalDays: 7, ...plans!.weekly },
    monthly: { intervalDays: 30, ...plans!.monthly },
    custom: { intervalDays: null, ...plans!.custom },
    minContribution: MIN_CONTRIBUTION,
    minDays: MIN_DAYS,
    maxDays: MAX_DAYS,
  };
}

/** Interest on what was saved, at release: contribution × rate × days saved ÷ 30. */
export function interestOn(contribs: { amount: unknown; createdAt: Date }[], ratePercent: number, until: Date): number {
  const total = contribs.reduce((s, c) => s + Number(c.amount) * (ratePercent / 100) * Math.max(0, (until.getTime() - c.createdAt.getTime()) / DAY) / 30, 0);
  return Math.round(total * 100) / 100;
}

export async function startGoal(userId: string, input: { frequency: GoalFrequency; amount: number; releaseDate: string; intervalDays?: number }) {
  const opts = await savingsOptions();
  const amount = Math.round(input.amount);
  if (!(amount >= MIN_CONTRIBUTION)) throw new SavingsGoalError(`The smallest amount is ${naira(MIN_CONTRIBUTION)}.`);
  const intervalDays = input.frequency === 'custom' ? Math.round(input.intervalDays ?? 0) : INTERVAL[input.frequency];
  if (!(intervalDays >= 1 && intervalDays <= 90)) throw new SavingsGoalError('Choose how often to save (every 1 to 90 days).');
  const release = new Date(input.releaseDate);
  const days = (release.getTime() - Date.now()) / DAY;
  if (!Number.isFinite(days) || days < MIN_DAYS - 1) throw new SavingsGoalError('Choose a release date at least a month away.');
  if (days > MAX_DAYS) throw new SavingsGoalError('Choose a release date within 3 years.');
  const active = await prisma.savingsGoal.count({ where: { userId, status: { in: ['active', 'stopped'] } } });
  if (active >= MAX_ACTIVE_GOALS) throw new SavingsGoalError(`You can have up to ${MAX_ACTIVE_GOALS} savings plans at a time.`);

  const goal = await prisma.savingsGoal.create({
    data: {
      userId, frequency: input.frequency, intervalDays, amount, interestRatePercent: opts[input.frequency].interestRatePercent,
      releaseDate: release, nextDueAt: new Date(),
    },
  });
  // The first contribution now, so they see it working.
  await contribute(goal.id).catch((e) => logger.warn({ error: (e as Error).message, goalId: goal.id }, 'First savings contribution failed'));
  return prisma.savingsGoal.findUnique({ where: { id: goal.id } });
}

/** Move one contribution from the wallet into the plan (or record it as missed). */
async function contribute(goalId: string, now = new Date()): Promise<'collected' | 'missed' | 'skipped'> {
  const goal = await prisma.savingsGoal.findUnique({ where: { id: goalId } });
  if (!goal || goal.status !== 'active' || goal.nextDueAt > now) return 'skipped';
  const amount = Number(goal.amount);
  // The next due day after now (a missed run doesn't pile up contributions).
  let next = new Date(goal.nextDueAt);
  while (next <= now) next = new Date(next.getTime() + goal.intervalDays * DAY);
  if (next > goal.releaseDate) next = new Date(goal.releaseDate.getTime() + DAY); // none after release

  const reference = `SAVE-${goal.id.slice(0, 8)}-${goal.nextDueAt.toISOString().slice(0, 10)}`;
  const result = await prisma.$transaction(async (tx) => {
    // Claim this due day once (reference is unique), so a second run the same day does nothing.
    const claimed = await tx.savingsGoal.updateMany({ where: { id: goal.id, status: 'active', nextDueAt: goal.nextDueAt }, data: { nextDueAt: next } });
    if (claimed.count === 0) return 'skipped' as const;
    const { withdrawable } = await withdrawableBalance(tx, goal.userId);
    const wallet = await ensureWallet(tx, goal.userId);
    const taken = withdrawable >= amount
      ? await tx.wallet.updateMany({ where: { id: wallet.id, mainBalance: { gte: amount } }, data: { mainBalance: { decrement: amount } } })
      : { count: 0 };
    if (taken.count === 0) {
      await tx.savingsContribution.create({ data: { goalId: goal.id, userId: goal.userId, amount, status: 'missed', reference } });
      await tx.savingsGoal.update({ where: { id: goal.id }, data: { missedCount: { increment: 1 } } });
      return 'missed' as const;
    }
    await postLedgerEntries(tx, [
      { account: `wallet_main:${goal.userId}`, debit: amount, credit: 0, reference, details: 'Savings plan contribution' },
      { account: `savings_goal:${goal.id}`, debit: 0, credit: amount, reference, details: 'Savings plan contribution' },
    ], crypto.randomUUID());
    await tx.savingsContribution.create({ data: { goalId: goal.id, userId: goal.userId, amount, status: 'collected', reference } });
    await tx.savingsGoal.update({ where: { id: goal.id }, data: { savedAmount: { increment: amount } } });
    return 'collected' as const;
  });
  if (result === 'missed') {
    await enqueueNotification({
      userId: goal.userId, type: 'savings_missed', title: 'Savings not added today',
      message: `Your wallet didn't have ${naira(amount)} for your savings plan, so today's saving was missed. Top up your wallet to keep it going.`,
      channels: ['push'],
    }).catch(() => null);
  }
  return result;
}

/** Pay out a plan on its release date: everything saved plus interest, into the main wallet. */
async function release(goalId: string, now = new Date()): Promise<boolean> {
  const goal = await prisma.savingsGoal.findUnique({ where: { id: goalId }, include: { contributions: { where: { status: 'collected' } } } });
  if (!goal || !['active', 'stopped'].includes(goal.status) || goal.releaseDate > now) return false;
  const saved = Number(goal.savedAmount);
  const interest = interestOn(goal.contributions, Number(goal.interestRatePercent), goal.releaseDate);
  const reference = `SAVE-RELEASE-${goal.id}`;
  const done = await prisma.$transaction(async (tx) => {
    const claimed = await tx.savingsGoal.updateMany({ where: { id: goal.id, status: { in: ['active', 'stopped'] } }, data: { status: 'released', releasedAt: now, interestPaid: interest } });
    if (claimed.count === 0) return false;
    const total = saved + interest;
    if (total > 0) {
      const wallet = await ensureWallet(tx, goal.userId);
      await tx.wallet.update({ where: { id: wallet.id }, data: { mainBalance: { increment: total } } });
      await postLedgerEntries(tx, [
        ...(saved > 0 ? [{ account: `savings_goal:${goal.id}`, debit: saved, credit: 0, reference, details: 'Savings plan released' }] : []),
        ...(interest > 0 ? [{ account: 'expense:savings_interest', debit: interest, credit: 0, reference, details: 'Interest on a savings plan' }] : []),
        { account: `wallet_main:${goal.userId}`, debit: 0, credit: total, reference, details: 'Savings plan released' },
      ], crypto.randomUUID());
    }
    return true;
  });
  if (done) {
    await enqueueNotification({
      userId: goal.userId, type: 'savings_released', title: 'Your savings are ready',
      message: `Your savings plan has ended: ${naira(saved)} saved${interest > 0 ? ` plus ${naira(interest)} interest` : ''} is now in your wallet.`,
      channels: ['push', 'email'],
    }).catch(() => null);
  }
  return done;
}

/** The daily run: contributions due today, then plans whose release date has come. */
export async function runSavingsGoals(now = new Date()) {
  const due = await prisma.savingsGoal.findMany({ where: { status: 'active', nextDueAt: { lte: now } }, select: { id: true } });
  let collected = 0, missed = 0;
  for (const g of due) {
    try {
      const r = await contribute(g.id, now);
      if (r === 'collected') collected++; else if (r === 'missed') missed++;
    } catch (e) {
      logger.error({ error: (e as Error).message, goalId: g.id }, 'Savings contribution failed');
    }
  }
  const ending = await prisma.savingsGoal.findMany({ where: { status: { in: ['active', 'stopped'] }, releaseDate: { lte: now } }, select: { id: true } });
  let released = 0;
  for (const g of ending) {
    try { if (await release(g.id, now)) released++; } catch (e) { logger.error({ error: (e as Error).message, goalId: g.id }, 'Savings release failed'); }
  }
  return { collected, missed, released };
}

/** Staff only (e.g. a closed account): end future contributions. Customers can't stop a plan. */
export async function stopGoal(userId: string, goalId: string) {
  const r = await prisma.savingsGoal.updateMany({ where: { id: goalId, userId, status: 'active' }, data: { status: 'stopped' } });
  if (r.count === 0) throw new SavingsGoalError('This savings plan is not running.', 404);
}

/** For the app: each plan with what's saved and the interest so far. */
export async function goalsFor(userId: string) {
  const goals = await prisma.savingsGoal.findMany({
    where: { userId }, orderBy: { createdAt: 'desc' }, take: 20,
    include: { contributions: { where: { status: 'collected' }, select: { amount: true, createdAt: true } } },
  });
  const now = new Date();
  return goals.map(({ contributions, ...g }) => ({
    id: g.id, frequency: g.frequency, intervalDays: g.intervalDays, amount: Number(g.amount), interestRatePercent: Number(g.interestRatePercent),
    savedAmount: Number(g.savedAmount), status: g.status, startDate: g.startDate, releaseDate: g.releaseDate, nextDueAt: g.nextDueAt, missedCount: g.missedCount,
    interestSoFar: g.status === 'released' ? Number(g.interestPaid) : interestOn(contributions, Number(g.interestRatePercent), now < g.releaseDate ? now : g.releaseDate),
    interestAtRelease: g.status === 'released' ? Number(g.interestPaid) : interestOn(contributions, Number(g.interestRatePercent), g.releaseDate),
    releasedAt: g.releasedAt,
  }));
}
