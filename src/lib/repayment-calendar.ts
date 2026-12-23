// ============================================================
// Payment calendar: one plan's repayments by day, for one month. The customer's app
// (Payments) and the admin (Users → Payments, application details) read the same thing,
// so both always show the same days as paid, paid late, missed or coming up.
// ============================================================
import prisma from './prisma';
import { dailyRestDayOf } from './loan-terms';

export type CalendarStatus = 'paid' | 'paid_late' | 'part_paid' | 'missed' | 'due' | 'upcoming';

export interface CalendarDay {
  /** YYYY-MM-DD in Lagos time. */
  date: string;
  status: CalendarStatus;
  installmentNumber: number;
  amount: number;
  amountPaid: number;
  lateFee: number;
  /** YYYY-MM-DD the payment was completed, if it was. */
  paidOn: string | null;
}

export interface PaymentCalendar {
  month: string;
  days: CalendarDay[];
  /** First and last due dates of the plan, so month arrows can stop there. */
  firstDay: string | null;
  lastDay: string | null;
  loan: {
    id: string;
    status: string;
    repaymentIntervalDays: number;
    /** Daily plans: the weekday with no payment (0 Sunday), else null. */
    restDay: number | null;
    started: boolean;
  } | null;
  /** Whole plan, not only this month. */
  summary: { total: number; paid: number; paidLate: number; missed: number; partPaid: number; upcoming: number };
}

export const lagosDay = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });

/** Status of one repayment as the calendar shows it. */
export function statusOf(r: { status: string; dueDate: Date; paidDate: Date | null; amountPaid: unknown }, today: string): CalendarStatus {
  const due = lagosDay(r.dueDate);
  if (r.status === 'paid') return r.paidDate && lagosDay(r.paidDate) > due ? 'paid_late' : 'paid';
  if (due < today) return Number(r.amountPaid) > 0 && r.status === 'partial' ? 'part_paid' : 'missed';
  if (r.status === 'overdue') return 'missed';
  if (due === today) return 'due';
  return r.status === 'partial' ? 'part_paid' : 'upcoming';
}

/**
 * The plan to show: the given loan, or the customer's latest plan that has a schedule
 * (running, in default or finished first, then one still waiting for the bike).
 */
async function pickLoan(userId: string, loanId?: string) {
  const select = { id: true, userId: true, status: true, repaymentIntervalDays: true, repaymentDayOfWeek: true, disbursedAt: true } as const;
  if (loanId) return prisma.loan.findFirst({ where: { id: loanId, userId }, select });
  const withSchedule = { userId, repayments: { some: {} } };
  return (
    (await prisma.loan.findFirst({ where: { ...withSchedule, status: { in: ['active', 'defaulted', 'completed'] } }, orderBy: { createdAt: 'desc' }, select })) ??
    (await prisma.loan.findFirst({ where: { ...withSchedule, status: 'approved' }, orderBy: { createdAt: 'desc' }, select }))
  );
}

export async function paymentCalendar(userId: string, opts: { month?: string | null; loanId?: string } = {}): Promise<PaymentCalendar | null> {
  const loan = await pickLoan(userId, opts.loanId);
  const empty = { total: 0, paid: 0, paidLate: 0, missed: 0, partPaid: 0, upcoming: 0 };
  const today = lagosDay(new Date());
  if (!loan) return { month: (opts.month && /^\d{4}-\d{2}$/.test(opts.month) ? opts.month : today.slice(0, 7)), days: [], firstDay: null, lastDay: null, loan: null, summary: empty };

  const repayments = await prisma.repayment.findMany({
    where: { loanId: loan.id },
    orderBy: { installmentNumber: 'asc' },
    select: { installmentNumber: true, dueDate: true, paidDate: true, status: true, amount: true, amountPaid: true, lateFee: true },
  });

  const all: CalendarDay[] = repayments.map((r) => ({
    date: lagosDay(r.dueDate),
    status: statusOf(r, today),
    installmentNumber: r.installmentNumber,
    amount: Number(r.amount),
    amountPaid: Number(r.amountPaid),
    lateFee: Number(r.lateFee),
    paidOn: r.paidDate ? lagosDay(r.paidDate) : null,
  }));

  const summary = { ...empty, total: all.length };
  for (const d of all) {
    if (d.status === 'paid') summary.paid++;
    else if (d.status === 'paid_late') summary.paidLate++;
    else if (d.status === 'missed') summary.missed++;
    else if (d.status === 'part_paid') summary.partPaid++;
    else summary.upcoming++;
  }

  const firstDay = all[0]?.date ?? null;
  const lastDay = all[all.length - 1]?.date ?? null;
  // Default month: this month, kept inside the plan.
  let month = opts.month && /^\d{4}-\d{2}$/.test(opts.month) ? opts.month : today.slice(0, 7);
  if (!opts.month && firstDay && month < firstDay.slice(0, 7)) month = firstDay.slice(0, 7);
  if (!opts.month && lastDay && month > lastDay.slice(0, 7)) month = lastDay.slice(0, 7);

  return {
    month,
    days: all.filter((d) => d.date.startsWith(month)),
    firstDay,
    lastDay,
    loan: {
      id: loan.id,
      status: loan.status,
      repaymentIntervalDays: loan.repaymentIntervalDays,
      restDay: dailyRestDayOf(loan.repaymentIntervalDays, loan.repaymentDayOfWeek),
      started: !!loan.disbursedAt,
    },
    summary,
  };
}
