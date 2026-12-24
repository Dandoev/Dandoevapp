// ============================================================
// Withdrawing while a bike plan is open: the wallet keeps what the plan needs soon and the
// rest can be withdrawn. Kept: everything due or overdue (with late fees) plus the next N
// payments (Admin → Loan Settings → "Payments kept in the wallet"). A plan with no schedule
// yet (applied for, approved, bike not received) keeps N payments of its instalment.
// A defaulted plan keeps everything. Used by the DandoEv app and the Rider app alike.
// ============================================================
import { type TxClient } from './prisma-types';
import { getWalletReserveInstalments } from './loan-settings';
import { withdrawableBalance } from './wallet';
import { repaymentsOwed, savingsOwed } from './wallet-owed';

/** A suspended customer can still sign in, but can't send wallet money to a bank. */
export const FROZEN_WALLET_MESSAGE = 'Your wallet is frozen, so you can\'t withdraw from it. Call DandoEv to sort it out.';

/** Plans that hold wallet money (same list as before this rule). */
export const HOLDING_PLAN_STATUSES = ['active', 'approved', 'under_review', 'pending', 'defaulted'] as const;

type Db = TxClient;

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface PlanReserve {
  /** Naira kept in the wallet for plan payments. */
  kept: number;
  /** Due today or earlier and still unpaid, late fees included. */
  overdue: number;
  /** How many upcoming payments are kept, per Loan Settings. */
  payments: number;
  /** A defaulted plan: nothing can be withdrawn. */
  defaulted: boolean;
  hasPlan: boolean;
}

/** What one plan needs kept, from its schedule (or its instalment while it has none). Pure, for tests. */
export function keptForPlan(
  plan: { status: string; monthlyRepayment: number },
  schedule: { amount: number; amountPaid: number; lateFee: number; dueDate: Date; status: string }[],
  payments: number,
  now: Date,
): { kept: number; overdue: number } {
  const unpaid = schedule.filter((r) => r.status !== 'paid').sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());
  if (!schedule.length) return { kept: r2(Math.max(0, plan.monthlyRepayment) * payments), overdue: 0 };
  const owed = (r: (typeof unpaid)[number]) => Math.max(0, r.amount + r.lateFee - r.amountPaid);
  const due = unpaid.filter((r) => r.dueDate.getTime() <= now.getTime());
  const next = unpaid.filter((r) => r.dueDate.getTime() > now.getTime()).slice(0, payments);
  const overdue = r2(due.reduce((t, r) => t + owed(r), 0));
  return { kept: r2(overdue + next.reduce((t, r) => t + owed(r), 0)), overdue };
}

export async function planReserve(db: Db, userId: string, now = new Date()): Promise<PlanReserve> {
  const plans = await db.loan.findMany({
    where: { userId, status: { in: [...HOLDING_PLAN_STATUSES] } },
    select: { id: true, status: true, monthlyRepayment: true },
  });
  if (!plans.length) return { kept: 0, overdue: 0, payments: 0, defaulted: false, hasPlan: false };
  const payments = await getWalletReserveInstalments();
  const schedule = await db.repayment.findMany({
    where: { loanId: { in: plans.map((p) => p.id) }, status: { not: 'paid' } },
    select: { loanId: true, amount: true, amountPaid: true, lateFee: true, dueDate: true, status: true },
  });
  let kept = 0, overdue = 0;
  for (const p of plans) {
    const rows = schedule.filter((r) => r.loanId === p.id).map((r) => ({ amount: Number(r.amount), amountPaid: Number(r.amountPaid), lateFee: Number(r.lateFee), dueDate: r.dueDate, status: r.status }));
    // A plan with paid rows only still has a schedule: count it as such, not as "no schedule".
    const hasSchedule = rows.length > 0 || (await db.repayment.count({ where: { loanId: p.id } })) > 0;
    const k = hasSchedule && !rows.length ? { kept: 0, overdue: 0 } : keptForPlan({ status: p.status, monthlyRepayment: Number(p.monthlyRepayment) }, rows, payments, now);
    kept += k.kept;
    overdue += k.overdue;
  }
  return { kept: r2(kept), overdue: r2(overdue), payments, defaulted: plans.some((p) => p.status === 'defaulted'), hasPlan: true };
}

export interface WithdrawableWithPlan {
  main: number;
  /** What the customer sees: main less what they owe now. Below zero when they owe more. */
  balance: number;
  bonus: number;
  /** What can be sent to the bank now. */
  withdrawable: number;
  reserve: PlanReserve;
  /** Why withdrawing is closed, or null. */
  blocked: string | null;
  /** One line on what is kept and why, or null without a plan. */
  note: string | null;
}

const naira = (n: number) => `₦${n.toLocaleString('en-NG', { maximumFractionDigits: 2 })}`;

/**
 * The wallet less the bonus and what the plan needs kept. The bonus also pays instalments,
 * so it counts towards what's kept: withdrawable = main − max(bonus, kept).
 */
export async function withdrawableWithPlan(db: Db, userId: string, now = new Date()): Promise<WithdrawableWithPlan> {
  const [money, reserve, user, paymentsDue, savingsDue] = await Promise.all([
    withdrawableBalance(db, userId),
    planReserve(db, userId, now),
    db.user.findUnique({ where: { id: userId }, select: { customerStatus: true } }),
    repaymentsOwed(db, userId, now),
    savingsOwed(db, userId),
  ]);
  const bal = { ...money, balance: r2(money.main - paymentsDue - savingsDue) };
  if (user?.customerStatus === 'suspended') return { ...bal, withdrawable: 0, reserve, blocked: FROZEN_WALLET_MESSAGE, note: null };
  const inMinus = bal.balance < 0 ? `Your wallet is in minus: you owe ${naira(-bal.balance)}. Top up to clear it before you withdraw.` : null;
  if (inMinus && !reserve.defaulted) return { ...bal, withdrawable: 0, reserve, blocked: inMinus, note: null };
  if (!reserve.hasPlan) return { ...bal, withdrawable: Math.max(0, r2(bal.withdrawable - savingsDue)), reserve, blocked: null, note: null };
  if (reserve.defaulted) {
    return { ...bal, withdrawable: 0, reserve, blocked: 'Your plan is in default, so your wallet money goes to what you owe. Call DandoEv to sort it out.', note: null };
  }
  const withdrawable = Math.max(0, r2(bal.main - Math.max(bal.bonus, reserve.kept) - savingsDue));
  const what = [
    reserve.overdue > 0 ? `${naira(reserve.overdue)} you owe now` : null,
    reserve.payments > 0 ? `your next ${reserve.payments === 1 ? 'payment' : `${reserve.payments} payments`}` : null,
  ].filter(Boolean).join(' and ');
  const note = reserve.kept > 0 ? `${naira(reserve.kept)} stays in your wallet for ${what || 'your plan'}. You can withdraw the rest.` : null;
  return { ...bal, withdrawable, reserve, blocked: null, note };
}
