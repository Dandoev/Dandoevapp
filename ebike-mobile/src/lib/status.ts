import type { Tone } from '../components/ui';
import type { LoanStatus, OrderStatus, RepaymentStatus } from './types';

/** Status words always pair with a colour — never colour alone. */
export const loanStatus: Record<LoanStatus, { label: string; tone: Tone }> = {
  pending: { label: 'Submitted', tone: 'neu' },
  under_review: { label: 'Under review', tone: 'warn' },
  approved: { label: 'Approved', tone: 'pos' },
  rejected: { label: 'Not approved', tone: 'neu' },
  active: { label: 'Active', tone: 'pos' },
  completed: { label: 'Completed', tone: 'pos' },
  defaulted: { label: 'Overdue', tone: 'crit' },
};

export const repaymentStatus: Record<RepaymentStatus, { label: string; tone: Tone }> = {
  upcoming: { label: 'Upcoming', tone: 'info' },
  paid: { label: 'Paid', tone: 'pos' },
  overdue: { label: 'Overdue', tone: 'crit' },
  failed: { label: 'Failed', tone: 'crit' },
  partial: { label: 'Part paid', tone: 'warn' },
};

export const orderStatus: Record<OrderStatus, { label: string; tone: Tone }> = {
  pending: { label: 'Pending', tone: 'neu' },
  confirmed: { label: 'Confirmed', tone: 'info' },
  processing: { label: 'Preparing', tone: 'info' },
  shipped: { label: 'Out for delivery', tone: 'info' },
  delivered: { label: 'Delivered', tone: 'pos' },
  cancelled: { label: 'Cancelled', tone: 'neu' },
};

/** Loans that are in the application stage rather than being repaid. */
export const isApplication = (s: LoanStatus) => s === 'pending' || s === 'under_review' || s === 'approved' || s === 'rejected';
