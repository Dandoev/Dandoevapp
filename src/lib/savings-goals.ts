// Savings plans customers start themselves, with or without a bike plan.
//
//   start:   choose how often (daily / weekly / monthly / every N days), how much each time and
//            the date the money is released. The interest rate (Admin → Loan Settings → savings
//            plans, % per month) is fixed for that plan when it starts.
//            and where it comes from: the customer's bank by direct debit ("bank", the default
//            when they have one set up) or their wallet.
//   each due day (the daily run, and straight away when it starts):
//            bank:   each bank account with a working direct debit is tried in turn. A debit the
//                    bank is still processing leaves the contribution "pending" until it settles
//                    (payment-settlement.ts puts it in the plan). Every account fails: the wallet
//                    is tried instead.
//            wallet: the amount moves from the main wallet into the plan. Bonus money from
//                    DandoEV can't be saved.
//            Neither has it: that contribution is missed (the customer is told) and the next one
//            is tried.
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
import { ensureWallet, withdrawableBalance } from './wallet';
import { getLoanTerms } from './loan-settings';
import { enqueueNotification } from './queue';
import { naira } from './customer-notice';
import { isWorkingMandate, userMandates } from './direct-debit';
import { chargeAuthorization, debitOutcome, DIRECT_DEBIT_SERVICE_CHARGE, PaystackDebitError, PAYSTACK_DEBIT_PREFIX } from './paystack-direct-debit';
import { debitMandate, monoPaymentReference, MONO_MIN_DEBIT } from './mono-direct-debit';
import { settleSuccessfulCharge } from './payment-settlement';
import { checkPaystackDebit } from './collection-service';

export type GoalSource = 'bank' | 'wallet';
/** Admin → Loan Settings: add the direct-debit service charge to savings debits (default off). */
const SAVINGS_DEBIT_CHARGE_KEY = 'savings_direct_debit_charge';
/** A bank debit with no answer after this long is given up on, and the wallet is tried. */
const PENDING_GIVE_UP_MS = 3 * 86_400_000;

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
    where: { userId, status: { in: ['pending', 'under_review', 'approved', 'active'] } },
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

/** Take one contribution: from the bank (wallet if that fails) or the wallet, or record it missed. */
async function contribute(goalId: string, now = new Date()): Promise<Outcome> {
  const goal = await prisma.savingsGoal.findUnique({ where: { id: goalId } });
  if (!goal || goal.status !== 'active' || goal.nextDueAt > now) return 'skipped';
  const amount = Number(goal.amount);
  // The next due day after now (a missed run doesn't pile up contributions).
  let next = new Date(goal.nextDueAt);
  while (next <= now) next = new Date(next.getTime() + goal.intervalDays * DAY);
  if (next > goal.releaseDate) next = new Date(goal.releaseDate.getTime() + DAY); // none after release

  const reference = `SAVE-${goal.id.slice(0, 8)}-${goal.nextDueAt.toISOString().slice(0, 10)}`;
  // Claim this due day once, so a second run the same day does nothing. The contribution starts
  // "pending" and becomes collected or missed below.
  const claimed = await prisma.$transaction(async (tx) => {
    const c = await tx.savingsGoal.updateMany({ where: { id: goal.id, status: 'active', nextDueAt: goal.nextDueAt }, data: { nextDueAt: next } });
    if (c.count === 0) return false;
    await tx.savingsContribution.create({ data: { goalId: goal.id, userId: goal.userId, amount, status: 'pending', reference } });
    return true;
  });
  if (!claimed) return 'skipped';

  if (goal.source === 'bank') {
    const r = await debitBank(goal, amount, reference).catch((e) => {
      logger.warn({ error: (e as Error).message, goalId: goal.id }, 'Savings bank debit errored; trying the wallet');
      return 'failed' as const;
    });
    if (r === 'success') return 'collected';
    if (r === 'processing') return 'pending';
  }
  return fromWallet(goal, amount, reference);
}

/**
 * The wallet pays a contribution still pending (a wallet plan, or the bank couldn't). Records it
 * missed, and tells the customer, if the wallet is short too.
 */
async function fromWallet(goal: Goal, amount: number, reference: string): Promise<Outcome> {
  const result = await prisma.$transaction(async (tx) => {
    const { withdrawable } = await withdrawableBalance(tx, goal.userId);
    const wallet = await ensureWallet(tx, goal.userId);
    const taken = withdrawable >= amount
      ? await tx.wallet.updateMany({ where: { id: wallet.id, mainBalance: { gte: amount } }, data: { mainBalance: { decrement: amount } } })
      : { count: 0 };
    const status = taken.count === 0 ? 'missed' : 'collected';
    // Only if still pending: a bank debit may have just settled it.
    const c = await tx.savingsContribution.updateMany({ where: { reference, status: 'pending' }, data: { status } });
    if (c.count === 0) throw new AlreadySettled();
    if (status === 'missed') {
      await tx.savingsGoal.update({ where: { id: goal.id }, data: { missedCount: { increment: 1 } } });
      return 'missed' as const;
    }
    await postLedgerEntries(tx, [
      { account: `wallet_main:${goal.userId}`, debit: amount, credit: 0, reference, details: 'Savings plan contribution' },
      { account: `savings_goal:${goal.id}`, debit: 0, credit: amount, reference, details: 'Savings plan contribution' },
    ], crypto.randomUUID());
    await tx.savingsGoal.update({ where: { id: goal.id }, data: { savedAmount: { increment: amount } } });
    return 'collected' as const;
  }).catch((e) => {
    if (e instanceof AlreadySettled) return 'skipped' as const;
    throw e;
  });
  if (result === 'missed') {
    await enqueueNotification({
      userId: goal.userId, type: 'savings_missed', title: 'Savings not added today',
      message: goal.source === 'bank'
        ? `We couldn't take ${naira(amount)} for your savings plan from your bank or your wallet, so this saving was missed. Check your bank account has the money, or top up your wallet, to keep it going.`
        : `Your wallet didn't have ${naira(amount)} for your savings plan, so today's saving was missed. Top up your wallet to keep it going.`,
      channels: ['push'],
    }).catch(() => null);
  }
  return result;
}
class AlreadySettled extends Error {}

async function savingsDebitCharge(): Promise<number> {
  const row = await prisma.systemConfig.findUnique({ where: { key: SAVINGS_DEBIT_CHARGE_KEY } }).catch(() => null);
  return row?.value === 'true' ? DIRECT_DEBIT_SERVICE_CHARGE : 0;
}

/**
 * Debit a contribution from the customer's bank: each account with a working direct debit in
 * turn, oldest first. 'processing': the bank is still working on it (don't try anything else).
 */
async function debitBank(goal: Goal, amount: number, contributionRef: string): Promise<'success' | 'processing' | 'failed'> {
  const [user, mandates, charge] = await Promise.all([
    prisma.user.findUnique({ where: { id: goal.userId }, select: { id: true, email: true } }),
    prisma.debitMandate.findMany({
      where: {
        userId: goal.userId, status: 'ready', readyToDebit: true, endDate: { gte: new Date() },
        OR: [{ monoMandateId: { not: null } }, { authorizationCode: { not: null } }],
      },
      orderBy: { createdAt: 'asc' },
    }),
    savingsDebitCharge(),
  ]);
  if (!user) return 'failed';
  const log = logger.child({ service: 'savings-debit', goalId: goal.id });
  for (const m of mandates) {
    const paystack = m.provider === 'paystack';
    if (!paystack && amount < MONO_MIN_DEBIT) continue;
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
      const debit = await debitMandate(m.monoMandateId!, total, reference, 'DandoEV savings');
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
  return 'failed';
}

/**
 * Bank debits still pending from earlier runs: ask Paystack about them, and once one has failed
 * (or had no answer for days), let the wallet pay that contribution instead.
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
      if (open.length && now.getTime() - c.createdAt.getTime() < PENDING_GIVE_UP_MS) continue; // still waiting on the bank
      if (await fromWallet(c.goal, Number(c.amount), c.reference) !== 'skipped') resolved++;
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
    id: g.id, frequency: g.frequency, intervalDays: g.intervalDays, source: g.source, amount: Number(g.amount), interestRatePercent: Number(g.interestRatePercent),
    savedAmount: Number(g.savedAmount), status: g.status, startDate: g.startDate, releaseDate: g.releaseDate, nextDueAt: g.nextDueAt, missedCount: g.missedCount,
    interestSoFar: g.status === 'released' ? Number(g.interestPaid) : interestOn(contributions, Number(g.interestRatePercent), now < g.releaseDate ? now : g.releaseDate),
    interestAtRelease: g.status === 'released' ? Number(g.interestPaid) : interestOn(contributions, Number(g.interestRatePercent), g.releaseDate),
    releasedAt: g.releasedAt,
  }));
}
