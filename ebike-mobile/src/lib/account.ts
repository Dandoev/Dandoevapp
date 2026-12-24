import { api } from './api';
import { useAsync } from './useAsync';
import { daysFromToday } from './format';
import { BNPL } from './bnpl';
import { isApplication } from './status';
import type { Loan, Notification, Order, Repayment, Savings } from './types';

export type Account = {
  name: string;
  /** Profile photo (a link that works for an hour), or null. */
  photoUrl: string | null;
  firstName: string;
  kycStatus: string;
  /** Gave their work details before we asked which areas they ride in. */
  needsWorkAreas: boolean;
  walletBalance: number;
  notifications: Notification[];
  unread: number;
  savings: Savings | null;
  /** Loan being repaid (active or defaulted). */
  loan: Loan | null;
  /** Most recent loan still in the application stage, when there's no loan being repaid. */
  application: Loan | null;
  /** Earliest unpaid repayment on the active loan. */
  nextDue: Repayment | null;
  isOverdue: boolean;
  daysLate: number;
  amountPaid: number;
  totalRepayable: number;
  progress: number;
  paymentsLeft: number;
  paymentsTotal: number;
  order: Order | null;
};

const UNPAID = ['upcoming', 'overdue', 'failed', 'partial'];

export function summarise(dashboard: any, loans: Loan[], orders: Order[], savings: Savings | null): Account {
  const profile = dashboard?.profile ?? {};
  const name: string = profile.name ?? '';
  const loan = loans.find(l => l.status === 'active' || l.status === 'defaulted') ?? null;
  const application = loan ? null : loans.find(l => isApplication(l.status)) ?? null;

  const reps = [...(loan?.repayments ?? [])].sort((a, b) => +new Date(a.dueDate) - +new Date(b.dueDate));
  const nextDue = reps.find(r => UNPAID.includes(r.status)) ?? null;
  const daysLate = nextDue ? Math.max(0, -daysFromToday(nextDue.dueDate)) : 0;
  const isOverdue = !!nextDue && (nextDue.status === 'overdue' || nextDue.status === 'failed' || daysLate > 0);
  // Newer plans: each payment includes the rider's savings, which aren't paid towards the bike.
  const savingsEach = Number((loan as { savingsInPayment?: number } | null)?.savingsInPayment ?? 0);
  const amountPaid = reps.reduce((s, r) => s + Number(r.amountPaid || 0), 0) - savingsEach * reps.filter(r => r.status === 'paid').length;
  const totalRepayable = Number(loan?.totalRepayable ?? 0);
  const notifications: Notification[] = dashboard?.notifications ?? [];

  return {
    name,
    photoUrl: profile.photoUrl ?? null,
    firstName: name.split(' ')[0] || '',
    kycStatus: profile.kycStatus ?? 'pending',
    needsWorkAreas: !!profile.needsWorkAreas,
    walletBalance: Number(profile.wallet?.mainBalance ?? savings?.mainBalance ?? 0),
    notifications,
    unread: typeof dashboard?.unreadCount === 'number' ? dashboard.unreadCount : notifications.filter(n => !n.isRead).length,
    savings,
    loan,
    application,
    nextDue,
    isOverdue,
    daysLate,
    amountPaid,
    totalRepayable,
    progress: totalRepayable ? (amountPaid / totalRepayable) * 100 : 0,
    paymentsLeft: reps.filter(r => r.status !== 'paid').length,
    paymentsTotal: reps.length,
    order: orders.find(o => o.status !== 'cancelled' && o.status !== 'delivered') ?? orders[0] ?? null,
  };
}

export function useAccount() {
  return useAsync(async () => {
    const [dashboard, loans, orders, savings] = await Promise.all([
      api('/api/user/dashboard'),
      api<{ data: Loan[] }>('/api/loans').then(r => r.data ?? []),
      api<{ data: Order[] }>('/api/orders').then(r => r.data ?? []).catch(() => [] as Order[]),
      api<{ data: Savings }>('/api/wallet/savings').then(r => r.data).catch(() => null),
    ]);
    return summarise(dashboard, loans, orders, savings);
  });
}

/** Late fee that applies once the grace period ends. */
export function lateFee(amount: number) {
  return Math.round(amount * (BNPL.lateFeePercent / 100));
}

export function graceEnds(dueDate: string) {
  const d = new Date(dueDate);
  d.setDate(d.getDate() + BNPL.gracePeriodDays);
  return d;
}
