// ============================================================
// A customer's savings as both apps show them:
//   - bike plan savings: part of each plan payment, kept in wallets.lockedSaving until the plan ends;
//   - their own savings plans (savings-goals.ts).
// A plan in default still counts: the savings are still the customer's and still locked.
// ============================================================
import prisma from './prisma';
import { ensureWallet } from './wallet';
import { goalsFor } from './savings-goals';
import { savingsPerRepayment } from './loan-engine';

/** Bike plans whose savings are shown. */
export const SAVING_PLAN_STATUSES = ['active', 'defaulted', 'approved'] as const;

const day = (d: Date) => d.toISOString().slice(0, 10);

/** The bike plan the savings belong to, newest first. */
function savingLoan(userId: string) {
  return prisma.loan.findFirst({
    where: { userId, status: { in: [...SAVING_PLAN_STATUSES] } },
    orderBy: { createdAt: 'desc' },
    include: { repayments: { orderBy: { dueDate: 'desc' }, take: 1, select: { dueDate: true } } },
  });
}

export async function planSavings(userId: string) {
  const [wallet, loan, old] = await Promise.all([
    ensureWallet(prisma, userId),
    savingLoan(userId),
    prisma.dailySaving.groupBy({ by: ['status'], where: { userId }, _count: { _all: true } }),
  ]);
  const oldCount = (st: string) => old.find((r) => r.status === st)?._count._all ?? 0;
  let collected = oldCount('collected'), missed = oldCount('missed'), pending = oldCount('pending');

  // Loans approved since Loan Settings collect savings inside each repayment instead of
  // daily records, so count the savings days from the repayments. Plans without savings in
  // their payments (every new plan) have no savings days.
  const inPayments = loan ? Number(loan.savingsPerDay) > 0 : false;
  if (loan && inPayments && collected + missed + pending === 0) {
    const rows = await prisma.repayment.groupBy({ by: ['status'], where: { loanId: loan.id }, _count: { _all: true } });
    const count = (...st: string[]) => rows.filter((r) => st.includes(r.status)).reduce((n, r) => n + r._count._all, 0) * loan.repaymentIntervalDays;
    collected = count('paid');
    missed = count('overdue', 'failed');
    pending = count('upcoming', 'partial');
  }

  let savingsPlan: Record<string, unknown> | null = null;
  if (loan) {
    const row = await prisma.systemConfig.findUnique({ where: { key: `loan_savings_plan:${loan.id}` } }).catch(() => null);
    try { savingsPlan = row?.value ? JSON.parse(row.value) : null; } catch { /* unreadable: leave it out */ }
  }

  return {
    saved: Number(wallet.lockedSaving),
    loanStatus: loan?.status ?? null,
    perDay: loan ? Number(loan.savingsPerDay) : 0,
    lockedUntil: inPayments || Number(wallet.lockedSaving) > 0 ? loan?.repayments[0]?.dueDate ?? null : null,
    savingsPlan,
    days: { collected, missed, pending, total: collected + missed + pending },
  };
}

/** Everything saved, for the savings card in both apps. */
export async function savingsOverview(userId: string) {
  const [plan, goals] = await Promise.all([planSavings(userId), goalsFor(userId)]);
  const own = goals.filter((g) => g.status === 'active' || g.status === 'stopped');
  const ownSaved = own.reduce((t, g) => t + g.savedAmount, 0);
  return { plan, own, ownSaved: Math.round(ownSaved * 100) / 100, total: Math.round((plan.saved + ownSaved) * 100) / 100 };
}

/** One month of the savings calendar from a plan's payments: each payment due is a day of saving. */
export async function planSavingsDays(userId: string, start: Date, end: Date) {
  const loan = await savingLoan(userId);
  const amount = loan ? savingsPerRepayment(loan) : 0;
  if (!loan || amount <= 0) return null;
  const [rows, range] = await Promise.all([
    prisma.repayment.findMany({ where: { loanId: loan.id, dueDate: { gte: start, lt: end } }, orderBy: { dueDate: 'asc' }, select: { dueDate: true, status: true } }),
    prisma.repayment.aggregate({ where: { loanId: loan.id }, _min: { dueDate: true }, _max: { dueDate: true } }),
  ]);
  return {
    days: rows.map((r) => ({
      date: day(r.dueDate),
      status: r.status === 'paid' ? 'collected' : r.status === 'overdue' || r.status === 'failed' ? 'missed' : 'pending',
      amount,
    })),
    firstDay: range._min.dueDate ? day(range._min.dueDate) : null,
    lastDay: range._max.dueDate ? day(range._max.dueDate) : null,
  };
}
