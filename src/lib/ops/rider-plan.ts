// ============================================================
// "My plan" in the Rider app: what's paid, what's left, and what to pay next.
// Paying uses the wallet through collectFromWallet, the same code that collects every
// other plan payment, so late fees, savings and plan completion follow the same rules.
// ============================================================
import prisma from '../prisma';
import { collectFromWallet } from '../wallet-collect';
import { lagosDay, statusOf, type CalendarStatus } from '../repayment-calendar';
import { normalizeChassis } from './common';
import { RiderControlError } from './rider-control';

const r2 = (n: number) => Math.round(n * 100) / 100;

export interface PlanRow {
  id: string; installmentNumber: number; dueDate: Date; paidDate: Date | null; status: string;
  amount: number; amountPaid: number; lateFee: number;
}

/** The figures on the My plan screen, from the plan's schedule. Pure, for tests. */
export function planFigures(rows: PlanRow[], now = new Date()) {
  const today = lagosDay(now);
  const owed = (r: PlanRow) => (r.status === 'paid' ? 0 : Math.max(0, r2(r.amount + r.lateFee - r.amountPaid)));
  const sorted = [...rows].sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime() || a.installmentNumber - b.installmentNumber);
  const unpaid = sorted.filter((r) => r.status !== 'paid');
  const due = unpaid.filter((r) => lagosDay(r.dueDate) <= today);
  const paid = r2(rows.reduce((t, r) => t + r.amountPaid, 0));
  const left = r2(unpaid.reduce((t, r) => t + owed(r), 0));
  const next = unpaid[0] ?? null;
  const payNow = due.length ? r2(due.reduce((t, r) => t + owed(r), 0)) : next ? owed(next) : 0;
  return {
    paid, left, total: r2(paid + left),
    payments: { total: rows.length, paid: rows.length - unpaid.length, missed: due.filter((r) => lagosDay(r.dueDate) < today).length },
    lateFees: r2(unpaid.reduce((t, r) => t + r.lateFee, 0)),
    next: next ? { id: next.id, number: next.installmentNumber, amount: owed(next), dueOn: lagosDay(next.dueDate), status: statusOf(next, today) } : null,
    /** Everything due today or earlier; with nothing due, the next payment. */
    payNow,
    endsOn: sorted.length ? lagosDay(sorted[sorted.length - 1].dueDate) : null,
    schedule: sorted.map((r) => ({
      number: r.installmentNumber, date: lagosDay(r.dueDate), amount: r2(r.amount + r.lateFee), lateFee: r.lateFee,
      status: statusOf(r, today) as CalendarStatus, paidOn: r.paidDate ? lagosDay(r.paidDate) : null,
    })),
  };
}

/** The plan for the bike they ride; failing that, their latest running one. */
async function planOf(userId: string, bikeUnitId: string) {
  const [unit, loans] = await Promise.all([
    prisma.bikeUnit.findUnique({ where: { id: bikeUnitId }, select: { chassisNumber: true } }),
    prisma.loan.findMany({
      where: { userId, status: { in: ['approved', 'active', 'defaulted', 'completed'] } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, status: true, chassisNumber: true, disbursedAt: true, completedAt: true, repaymentIntervalDays: true, bike: { select: { name: true } } },
    }),
  ]);
  const chassis = unit ? normalizeChassis(unit.chassisNumber) : '';
  return loans.find((l) => l.chassisNumber && normalizeChassis(l.chassisNumber) === chassis)
    ?? loans.find((l) => l.status === 'active' || l.status === 'defaulted')
    ?? null;
}

async function rowsOf(loanId: string): Promise<PlanRow[]> {
  const rows = await prisma.repayment.findMany({
    where: { loanId },
    select: { id: true, installmentNumber: true, dueDate: true, paidDate: true, status: true, amount: true, amountPaid: true, lateFee: true },
  });
  return rows.map((r) => ({ ...r, amount: Number(r.amount), amountPaid: Number(r.amountPaid), lateFee: Number(r.lateFee) }));
}

/** GET /plan. `plan` is null for a rider who bought the bike outright. */
export async function riderPlan(userId: string, bikeUnitId: string) {
  const loan = await planOf(userId, bikeUnitId);
  if (!loan) return { plan: null };
  const [rows, wallet] = await Promise.all([rowsOf(loan.id), prisma.wallet.findUnique({ where: { userId }, select: { mainBalance: true } })]);
  return {
    plan: {
      id: loan.id, bike: loan.bike.name, status: loan.status, started: !!loan.disbursedAt, everyDays: loan.repaymentIntervalDays,
      completedAt: loan.completedAt?.toISOString() ?? null, walletBalance: Number(wallet?.mainBalance ?? 0), ...planFigures(rows),
    },
  };
}

/**
 * POST /plan/pay { paymentId, amount }: pay what's due, or the next payment early, from the wallet.
 * `paymentId` and `amount` are what the rider saw: if either has changed since, nothing is taken.
 */
export async function payPlan(userId: string, bikeUnitId: string, b: { paymentId?: unknown; amount?: unknown }) {
  const { plan } = await riderPlan(userId, bikeUnitId);
  if (!plan?.next) throw new RiderControlError('There is nothing to pay on your plan.', 409, 'nothing_due');
  if (!plan.started) throw new RiderControlError('Your payments start once you have your bike.', 409, 'not_started');
  if (b.paymentId !== plan.next.id || Number(b.amount) !== plan.payNow) throw new RiderControlError('Your plan has just changed. Check the amount and try again.', 409, 'changed');
  if (plan.walletBalance < plan.payNow) throw new RiderControlError('Your wallet doesn’t have enough for this payment. Add money first.', 402, 'insufficient_funds');
  const nothingDue = plan.next.status === 'upcoming' || (plan.next.status === 'part_paid' && plan.next.dueOn > lagosDay(new Date()));
  const r = await collectFromWallet(userId, { alsoPay: nothingDue ? plan.next.id : null });
  if (!r.count) throw new RiderControlError("The payment didn't go through and nothing was taken. Try again.", 502, 'not_paid');
  return { paid: r2(r.paid), ...(await riderPlan(userId, bikeUnitId)) };
}
