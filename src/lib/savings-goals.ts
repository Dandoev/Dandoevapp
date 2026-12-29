// Savings plans customers start themselves, with or without a bike plan.
//
//   start:   choose how often (daily / weekly / monthly / every N days), how much each time and
//            the date the money is released. The interest rate (Admin → Loan Settings → savings
//            plans, % per month) is fixed for that plan when it starts.
//            and where it comes from: the customer's bank by direct debit ("bank", the default
//            when they have one set up) or their wallet.
//   each due day (the daily run, and straight away when it starts):
//            1. the main wallet pays what it can (bonus money from DandoEv can't be saved);
//            2. a "bank" plan debits only the rest from the bank: each account with a working
//               direct debit in turn. A debit the bank is still processing leaves the contribution
//               "pending" until it settles (payment-settlement.ts puts it in the plan);
//            3. what neither has is "owed": the customer is told, it shows as a minus in their
//               wallet (wallet-owed.ts), and every daily run and top-up tries it again.
//            A "wallet" plan never debits the bank: the customer chose that when starting it.
//   release date: everything saved goes back to the main wallet with the interest:
//            each contribution × monthly rate × days it was saved ÷ 30.
//   once chosen, a plan is locked: one at a time, no changing or stopping it; it runs until its
//            release date. Staff can stop one (e.g. a closed account).
//
// Ledger: wallet_main:<user> (or platform_cash:paystack for a bank debit) ↔ savings_goal:<goal>;
// interest from expense:savings_interest. Separate from wallets.lockedSaving (a bike plan's
// compulsory savings).
import crypto from 'crypto';
import prisma from './prisma';
import logger from './logger';
import { postLedgerEntries } from './ledger';
import { ensureWallet } from './wallet';
import { markContributionOwed, payContributionFromWallet } from './savings-owed';
import { getLoanTerms } from './loan-settings';
import { enqueueNotification } from './queue';
import { naira } from './customer-notice';
import { isWorkingMandate, userMandates } from './direct-debit';
import { chargeAuthorization, debitOutcome, DIRECT_DEBIT_SERVICE_CHARGE, PaystackDebitError, PAYSTACK_DEBIT_PREFIX } from './paystack-direct-debit';
import { debitMandate, monoPaymentReference, MONO_MIN_DEBIT } from './mono-direct-debit';
import { settleSuccessfulCharge } from './payment-settlement';
import { checkPaystackDebit } from './collection-service';
import type { TxClient } from './prisma-types';

export type GoalSource = 'bank' | 'wallet';
/** Admin → Loan Settings: add the direct-debit service charge to savings debits (default off). */
const SAVINGS_DEBIT_CHARGE_KEY = 'savings_direct_debit_charge';
/** A bank debit with no answer after this long is given up on: the wallet is tried, then it is owed. */
const PENDING_GIVE_UP_MS = 3 * 86_400_000;
/** A bank account that refused a contribution isn't asked for it again until the next day's run. */
const BANK_RETRY_MS = 20 * 3_600_000;

export type GoalFrequency = 'daily' | 'weekly' | 'monthly' | 'custom';
const INTERVAL: Record<Exclude<GoalFrequency, 'custom'>, number> = { daily: 1, weekly: 7, monthly: 30 };
const DAY = 86_400_000;
export const MIN_CONTRIBUTION = 100;
/** One plan at a time: once chosen it is locked in. */
export const MAX_ACTIVE_GOALS = 1;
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

export async function startGoal(userId: string, input: { frequency: GoalFrequency; amount: number; releaseDate: string; intervalDays?: number; source?: GoalSource }) {
  const opts = await savingsOptions();
  const amount = Math.round(input.amount);
  if (!(amount >= MIN_CONTRIBUTION)) throw new SavingsGoalError(`The smallest amount is ${naira(MIN_CONTRIBUTION)}.`);
  const intervalDays = input.frequency === 'custom' ? Math.round(input.intervalDays ?? 0) : INTERVAL[input.frequency];
  if (!(intervalDays >= 1 && intervalDays <= 90)) throw new SavingsGoalError('Choose how often to save (every 1 to 90 days).');
  const release = new Date(input.releaseDate);
  const days = (release.getTime() - Date.now()) / DAY;
  if (!Number.isFinite(days) || days < MIN_DAYS - 1) throw new SavingsGoalError('Choose a release date at least a month away.');
  if (days > MAX_DAYS) throw new SavingsGoalError('Choose a release date within 3 years.');
  // Locked in: once a plan is chosen there is no second one, no changing it and no stopping it.
  const active = await prisma.savingsGoal.count({ where: { userId, status: { in: ['active', 'stopped'] } } });
  if (active >= MAX_ACTIVE_GOALS) throw new SavingsGoalError('You already have a savings plan. It is locked until its release date, so another can’t be started.', 409);
  if (await bikePlanSavings(userId)) throw new SavingsGoalError('You chose a savings plan with your bike plan. It is locked until your plan ends, so another can’t be started.', 409);
  const source: GoalSource = input.source === 'bank' ? 'bank' : 'wallet';
  if (source === 'bank' && !(await userMandates(userId)).some(isWorkingMandate)) {
    throw new SavingsGoalError('Link your bank account for direct debit first, then start the plan.', 412);
  }

  const goal = await prisma.savingsGoal.create({
    data: {
      userId, frequency: input.frequency, intervalDays, amount, source, interestRatePercent: opts[input.frequency].interestRatePercent,
      releaseDate: release, nextDueAt: new Date(),
    },
  });
  // The first contribution now, so they see it working.
  await contribute(goal.id).catch((e) => logger.warn({ error: (e as Error).message, goalId: goal.id }, 'First savings contribution failed'));
  return prisma.savingsGoal.findUnique({ where: { id: goal.id } });
}

/** The savings plan chosen with a live bike plan (stored when they applied), if any. */
export async function bikePlanSavings(userId: string): Promise<{ type: string; label: string; amount: number } | null> {
  const loan = await prisma.loan.findFirst({
    where: { userId, status: { in: ['pending', 'under_review', 'approved', 'active', 'defaulted'] } },
    orderBy: { createdAt: 'desc' }, select: { id: true },
  });
  if (!loan) return null;
  const row = await prisma.systemConfig.findUnique({ where: { key: `loan_savings_plan:${loan.id}` } }).catch(() => null);
  try {
    const plan = row?.value ? JSON.parse(row.value) : null;
    if (!plan?.type || plan.type === 'none') return null;
    return { type: String(plan.type), label: String(plan.intervalLabel || plan.type), amount: Number(plan.amountPerContribution) || 0 };
  } catch {
    return null;
  }
}

type Outcome = 'collected' | 'missed' | 'pending' | 'skipped';
type Goal = NonNullable<Awaited<ReturnType<typeof prisma.savingsGoal.findUnique>>>;

/** Start today's contribution and collect it. `useBank` false: the bank has just refused this plan. */
async function contribute(goalId: string, now = new Date(), useBank = true): Promise<Outcome> {
  const goal = await prisma.savingsGoal.findUnique({ where: { id: goalId } });
  if (!goal || goal.status !== 'active' || goal.nextDueAt > now) return 'skipped';
  // The next due day after now (days the run didn't happen don't pile up).
  let next = new Date(goal.nextDueAt);
  while (next <= now) next = new Date(next.getTime() + goal.intervalDays * DAY);
  if (next > goal.releaseDate) next = new Date(goal.releaseDate.getTime() + DAY); // none after release

  const reference = `SAVE-${goal.id.slice(0, 8)}-${goal.nextDueAt.toISOString().slice(0, 10)}`;
  // Claim this due day once, so a second run the same day does nothing. The contribution starts
  // "pending" and becomes collected or owed below.
  const claimed = await prisma.$transaction(async (tx) => {
    const c = await tx.savingsGoal.updateMany({ where: { id: goal.id, status: 'active', nextDueAt: goal.nextDueAt }, data: { nextDueAt: next } });
    if (c.count === 0) return false;
    await tx.savingsContribution.create({ data: { goalId: goal.id, userId: goal.userId, amount: goal.amount, status: 'pending', reference } });
    return true;
  });
  if (!claimed) return 'skipped';
  return (await collectContribution(goal, reference, 'pending', { useBank, tell: true })).outcome;
}

/**
 * Collect one contribution: the wallet first, then the bank for only what the wallet didn't have.
 * What is left after both is owed. `bankFailed`: a debit was tried just now and refused.
 */
async function collectContribution(goal: Goal, reference: string, status: 'pending' | 'owed', opts: { useBank: boolean; tell: boolean }): Promise<{ outcome: Outcome; bankFailed: boolean }> {
  const wallet = await payContributionFromWallet(reference);
  if (!wallet) return { outcome: 'skipped', bankFailed: false };
  if (wallet.remaining <= 0) return { outcome: 'collected', bankFailed: false };

  let bankFailed = false;
  if (goal.source === 'bank' && opts.useBank) {
    // An owed one goes back to "pending" while the bank is asked, so a top-up can't pay it too.
    if (status === 'owed') {
      const claimed = await prisma.$transaction(async (tx) => {
        const c = await tx.savingsContribution.updateMany({ where: { reference, status: 'owed' }, data: { status: 'pending', createdAt: new Date() } });
        if (c.count > 0) await tx.savingsGoal.update({ where: { id: goal.id }, data: { missedCount: { decrement: 1 } } });
        return c.count > 0;
      });
      if (!claimed) return { outcome: 'skipped', bankFailed: false };
    }
    const r = await debitBank(goal, wallet.remaining, reference).catch((e) => {
      logger.warn({ error: (e as Error).message, goalId: goal.id }, 'Savings bank debit errored');
      return 'failed' as const;
    });
    if (r === 'success') return { outcome: 'collected', bankFailed: false };
    if (r === 'processing') return { outcome: 'pending', bankFailed: false };
    bankFailed = r === 'failed';
  }

  await markContributionOwed(goal.id, reference);
  if (opts.tell) await tellOwed(goal, wallet.taken, wallet.remaining);
  return { outcome: 'missed', bankFailed };
}

async function tellOwed(goal: Goal, taken: number, owed: number) {
  await enqueueNotification({
    userId: goal.userId, type: 'savings_missed', title: taken > 0 ? 'Part of your saving is still owed' : 'Your saving is still owed',
    message: `${taken > 0 ? `We took ${naira(taken)} from your wallet for your savings plan, but ` : ''}${naira(owed)} ${taken > 0 ? 'is' : 'for your savings plan is'} still owed because ${goal.source === 'bank' ? "your wallet and bank didn't have enough" : "your wallet didn't have enough"}. It shows as a minus in your wallet. Top up to clear it.`,
    channels: ['push'],
  }).catch(() => null);
}

async function savingsDebitCharge(): Promise<number> {
  const row = await prisma.systemConfig.findUnique({ where: { key: SAVINGS_DEBIT_CHARGE_KEY } }).catch(() => null);
  return row?.value === 'true' ? DIRECT_DEBIT_SERVICE_CHARGE : 0;
}

/**
 * Debit a contribution from the customer's bank: each account with a working direct debit in
 * turn, oldest first. 'processing': the bank is still working on it (don't try anything else).
 * 'none': no account could be asked (none linked, under Mono's minimum, or refused today already).
 */
async function debitBank(goal: Goal, amount: number, contributionRef: string): Promise<'success' | 'processing' | 'failed' | 'none'> {
  const [user, mandates, charge, earlier] = await Promise.all([
    prisma.user.findUnique({ where: { id: goal.userId }, select: { id: true, email: true } }),
    prisma.debitMandate.findMany({
      where: {
        userId: goal.userId, status: 'ready', readyToDebit: true, endDate: { gte: new Date() },
        OR: [{ monoMandateId: { not: null } }, { authorizationCode: { not: null } }],
      },
      orderBy: { createdAt: 'asc' },
    }),
    savingsDebitCharge(),
    prisma.paymentTransaction.findMany({
      where: { userId: goal.userId, status: 'failed', createdAt: { gte: new Date(Date.now() - BANK_RETRY_MS) }, metadata: { path: ['contributionRef'], equals: contributionRef } },
      select: { metadata: true },
    }),
  ]);
  if (!user) return 'none';
  const refused = new Set(earlier.map((t) => (t.metadata as Record<string, unknown> | null)?.mandateId));
  let asked = false;
  const log = logger.child({ service: 'savings-debit', goalId: goal.id });
  for (const m of mandates) {
    const paystack = m.provider === 'paystack';
    if (refused.has(m.id)) continue;
    if (!paystack && amount < MONO_MIN_DEBIT) continue;
    asked = true;
    const serviceCharge = paystack ? charge : 0;
    const total = amount + serviceCharge;
    const reference = monoPaymentReference(paystack ? PAYSTACK_DEBIT_PREFIX : 'DDS');
    const txn = await prisma.paymentTransaction.create({
      data: {
        userId: user.id, provider: paystack ? 'paystack' : 'mono', providerRef: reference, amount: total, status: 'pending',
        metadata: { purpose: 'savings_contribution', method: 'direct_debit', goalId: goal.id, contributionRef, mandateId: m.id, serviceCharge },
      },
    });
    try {
      if (paystack) {
        if (!m.authorizationCode) throw new Error('No authorization code');
        const debit = await chargeAuthorization({
          authorizationCode: m.authorizationCode, email: user.email, amountNaira: total, reference,
          metadata: { type: 'savings_contribution', goal_id: goal.id, mandate_id: m.id, service_charge: serviceCharge },
        });
        const outcome = debitOutcome(debit.status);
        if (outcome === 'success') {
          await settleSuccessfulCharge({ reference, status: 'success', amount: Number(debit.amount) || Math.round(total * 100), channel: 'direct_debit' });
          return 'success';
        }
        if (outcome === 'pending') return 'processing';
        throw new Error(debit.gateway_response || `Paystack debit ${debit.status}`);
      }
      const debit = await debitMandate(m.monoMandateId!, total, reference, 'DandoEv savings');
      if (debit.status === 'successful') {
        await settleSuccessfulCharge({ reference, status: 'success', amount: Math.round(total * 100), channel: 'mono_direct_debit' });
        return 'success';
      }
      if (debit.status === 'processing' || !debit.status) return 'processing';
      throw new Error(debit.message || `Mono debit ${debit.status}`);
    } catch (err) {
      // No answer from Paystack: it may still go through, so don't take it twice.
      if (err instanceof PaystackDebitError && err.status === 502) return 'processing';
      await prisma.paymentTransaction.update({ where: { id: txn.id }, data: { status: 'failed', metadata: { ...(txn.metadata as object), error: String((err as Error).message).slice(0, 300) } } });
      log.warn({ error: (err as Error).message, mandateId: m.id }, 'Savings bank debit failed; trying the next account');
    }
  }
  return asked ? 'failed' : 'none';
}

/**
 * Bank debits still pending from earlier runs: ask Paystack about them, and once one has failed
 * (or had no answer for days), let the wallet pay that contribution; what it can't is owed.
 */
async function resolvePending(now: Date): Promise<number> {
  const pending = await prisma.savingsContribution.findMany({
    where: { status: 'pending', createdAt: { lte: new Date(now.getTime() - 30 * 60_000) } },
    include: { goal: true },
    take: 500,
  });
  let resolved = 0;
  const log = logger.child({ service: 'savings-debit' });
  for (const c of pending) {
    if (!c.reference) continue;
    try {
      const txns = await prisma.paymentTransaction.findMany({
        where: { metadata: { path: ['contributionRef'], equals: c.reference } },
        orderBy: { createdAt: 'desc' },
        select: { id: true, provider: true, providerRef: true, status: true, createdAt: true, metadata: true },
      });
      if (txns.some((t) => t.status === 'success')) continue; // settled: the contribution is already updated
      let open = txns.filter((t) => t.status === 'pending');
      for (const t of open.filter((t) => t.provider === 'paystack')) {
        const state = await checkPaystackDebit(t, log);
        if (state === 'settled') { resolved++; open = []; break; }
        if (state === 'failed') open = open.filter((o) => o.id !== t.id);
      }
      const lastAsked = Math.max(...open.map((t) => t.createdAt.getTime()));
      if (open.length && now.getTime() - lastAsked < PENDING_GIVE_UP_MS) continue; // still waiting on the bank
      const r = await collectContribution(c.goal, c.reference, 'pending', { useBank: false, tell: true });
      if (r.outcome !== 'skipped') resolved++;
    } catch (e) {
      log.warn({ error: (e as Error).message, reference: c.reference }, 'Could not resolve a pending savings debit');
    }
  }
  return resolved;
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
    await dropOwed(tx, goal.id);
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

/** A plan that has ended collects nothing more, so its unpaid savings are no longer owed. */
async function dropOwed(tx: TxClient, goalId: string) {
  await tx.savingsContribution.updateMany({ where: { goalId, status: 'owed' }, data: { status: 'missed' } });
}

/** The daily run: savings owed from before, contributions due today, then plans whose release date has come. */
export async function runSavingsGoals(now = new Date()) {
  const due = await prisma.savingsGoal.findMany({ where: { status: 'active', nextDueAt: { lte: now } }, select: { id: true } });
  let collected = 0, missed = 0;
  // Oldest first. Once the bank refuses a plan's debit, the rest of that plan's aren't sent to it
  // in this run (each refused debit can cost the customer a bank fee).
  const owed = await prisma.savingsContribution.findMany({
    where: { status: 'owed', goal: { status: 'active', releaseDate: { gt: now } } },
    include: { goal: true }, orderBy: { reference: 'asc' },
  });
  const bankRefused = new Set<string>();
  for (const c of owed) {
    if (!c.reference) continue;
    try {
      const r = await collectContribution(c.goal, c.reference, 'owed', { useBank: !bankRefused.has(c.goalId), tell: false });
      if (r.bankFailed) bankRefused.add(c.goalId);
      if (r.outcome === 'collected') collected++;
    } catch (e) {
      logger.error({ error: (e as Error).message, reference: c.reference }, 'Owed savings could not be collected');
    }
  }
  for (const g of due) {
    try {
      const r = await contribute(g.id, now, !bankRefused.has(g.id));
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
  const resolved = await resolvePending(now);
  return { collected, missed, released, resolved };
}

/**
 * A plan paid from the wallet moves to direct debit from the bank. The only change a locked plan
 * allows (amount, how often and the release date stay as chosen), and only this way round.
 */
export async function switchGoalToBank(userId: string, goalId: string) {
  if (!(await userMandates(userId)).some(isWorkingMandate)) {
    throw new SavingsGoalError('Link your bank account for direct debit first.', 412);
  }
  const r = await prisma.savingsGoal.updateMany({ where: { id: goalId, userId, status: 'active', source: 'wallet' }, data: { source: 'bank' } });
  if (r.count === 0) throw new SavingsGoalError('This savings plan is not running from your wallet.', 404);
  return prisma.savingsGoal.findUnique({ where: { id: goalId } });
}

/** Staff only (e.g. a closed account): end future contributions. Customers can't stop a plan. */
export async function stopGoal(userId: string, goalId: string) {
  const r = await prisma.$transaction(async (tx) => {
    const stopped = await tx.savingsGoal.updateMany({ where: { id: goalId, userId, status: 'active' }, data: { status: 'stopped' } });
    if (stopped.count > 0) await dropOwed(tx, goalId);
    return stopped;
  });
  if (r.count === 0) throw new SavingsGoalError('This savings plan is not running.', 404);
}

export type GoalDay = { date: string; status: 'collected' | 'missed' | 'pending'; amount: number };
type DayGoal = { amount: unknown; intervalDays: number; status: string; nextDueAt: Date; releaseDate: Date };
type DayContribution = { reference: string | null; status: string; amount: unknown; createdAt: Date };

/**
 * Every saving day of a plan, oldest first, for the savings calendar: the days already due, then
 * the ones to come. The due day is in the reference (SAVE-<plan>-<day>); a "-W…" ending is a part
 * the wallet paid, so the day only counts as saved once the row without it is collected.
 */
export function goalDays(goal: DayGoal, contributions: DayContribution[]): GoalDay[] {
  const days = new Map<string, GoalDay>();
  for (const c of contributions) {
    const [, due, part] = /^SAVE-.{8}-(\d{4}-\d{2}-\d{2})(-W.*)?$/.exec(c.reference ?? '') ?? [];
    const date = due ?? c.createdAt.toISOString().slice(0, 10);
    const d: GoalDay = days.get(date) ?? { date, status: 'pending', amount: 0 };
    d.amount = Math.round((d.amount + Number(c.amount)) * 100) / 100;
    if (!part) d.status = c.status === 'collected' ? 'collected' : c.status === 'pending' ? 'pending' : 'missed';
    days.set(date, d);
  }
  if (goal.status === 'active' && goal.intervalDays >= 1) {
    for (let t = goal.nextDueAt.getTime(); t <= goal.releaseDate.getTime(); t += goal.intervalDays * DAY) {
      const date = new Date(t).toISOString().slice(0, 10);
      if (!days.has(date)) days.set(date, { date, status: 'pending', amount: Number(goal.amount) });
    }
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** One month of the savings calendar for a customer's own plan. Null: not their plan. */
export async function goalSavingsDays(userId: string, goalId: string, start: Date, end: Date) {
  const goal = await prisma.savingsGoal.findFirst({
    where: { id: goalId, userId },
    include: { contributions: { select: { reference: true, status: true, amount: true, createdAt: true } } },
  });
  if (!goal) return null;
  const all = goalDays(goal, goal.contributions);
  const from = start.toISOString().slice(0, 10), to = end.toISOString().slice(0, 10);
  return { days: all.filter((d) => d.date >= from && d.date < to), firstDay: all[0]?.date ?? null, lastDay: all.at(-1)?.date ?? null };
}

/** Day counts for the savings card, and what is still owed (older "missed" days are never collected). */
function dayCounts(goal: DayGoal, contributions: DayContribution[]) {
  const all = goalDays(goal, contributions);
  const count = (st: GoalDay['status']) => all.filter((d) => d.status === st).length;
  const owed = contributions.filter((c) => c.status === 'owed');
  return {
    collected: count('collected'), missed: count('missed'), pending: count('pending'), total: all.length,
    owed: owed.length, owedAmount: Math.round(owed.reduce((t, c) => t + Number(c.amount), 0) * 100) / 100,
  };
}

/** For the app: each plan with what's saved and the interest so far. */
export async function goalsFor(userId: string) {
  const goals = await prisma.savingsGoal.findMany({
    where: { userId }, orderBy: { createdAt: 'desc' }, take: 20,
    include: { contributions: { select: { reference: true, status: true, amount: true, createdAt: true } } },
  });
  const now = new Date();
  return goals.map(({ contributions: all, ...g }) => ({ g, all, contributions: all.filter((c) => c.status === 'collected') })).map(({ g, all, contributions }) => ({
    id: g.id, frequency: g.frequency, intervalDays: g.intervalDays, source: g.source, amount: Number(g.amount), interestRatePercent: Number(g.interestRatePercent),
    savedAmount: Number(g.savedAmount), status: g.status, startDate: g.startDate, releaseDate: g.releaseDate, nextDueAt: g.nextDueAt, missedCount: g.missedCount,
    interestSoFar: g.status === 'released' ? Number(g.interestPaid) : interestOn(contributions, Number(g.interestRatePercent), now < g.releaseDate ? now : g.releaseDate),
    interestAtRelease: g.status === 'released' ? Number(g.interestPaid) : interestOn(contributions, Number(g.interestRatePercent), g.releaseDate),
    releasedAt: g.releasedAt,
    days: dayCounts(g, all),
  }));
}
