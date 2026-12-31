import { describe, expect, it } from 'vitest';
import { customerStatusNow, isMoneyIn, lagosMonth, lastMonths, monoPassRate, startOfLagosToday, stillOwed } from '@/lib/admin-figures';

describe('admin figures', () => {
  it('starts the day at midnight in Lagos', () => {
    expect(startOfLagosToday(new Date('2026-12-31T23:30:00Z')).toISOString()).toBe('2026-12-31T23:00:00.000Z');
    expect(startOfLagosToday(new Date('2026-12-31T10:00:00Z')).toISOString()).toBe('2026-12-30T23:00:00.000Z');
  });
  it('puts late-night payments in the Lagos month, across a new year', () => {
    const now = new Date('2026-12-31T23:30:00Z'); // already 1 January in Lagos
    const { since, months } = lastMonths(6, now);
    expect(months.map((m) => m.key)).toEqual(['2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01']);
    expect(months[5].month).toBe('Jan');
    expect(since.toISOString()).toBe('2026-07-31T23:00:00.000Z');
    expect(lagosMonth(now)).toBe('2027-01');
  });
  it('leaves payouts and wallet spending out of money in', () => {
    expect(isMoneyIn({ provider: 'paystack', metadata: { purpose: 'wallet_topup' } })).toBe(true);
    expect(isMoneyIn({ provider: 'paystack', metadata: { kind: 'payout' } })).toBe(false);
    expect(isMoneyIn({ provider: 'wallet', metadata: { purpose: 'battery_swap' } })).toBe(false);
    expect(isMoneyIn({ provider: 'mono', metadata: null })).toBe(true);
  });
  it('counts the late fee in what is owed', () => {
    expect(stillOwed({ amount: '2812.00', amountPaid: '1233.59', lateFee: '56' })).toBe(1634.41);
    expect(stillOwed({ amount: 2812, amountPaid: 2868, lateFee: 56 })).toBe(0);
  });
  it('counts each application once in the Mono pass rate', () => {
    const c = (loanId: string, canAfford: boolean | null) => ({ loanId, canAfford });
    // a: one account refused, another passed. b: refused. c: passed. d: no answer.
    expect(monoPassRate([c('a', false), c('a', true), c('b', false), c('c', true), c('d', null)])).toEqual({ percent: 67, passed: 2, checked: 3 });
    expect(monoPassRate([])).toEqual({ percent: null, passed: 0, checked: 0 });
  });
  it('shows a customer on a plan as on one', () => {
    expect(customerStatusNow('bnpl_applicant', [{ status: 'active' }])).toBe('active_bnpl');
    expect(customerStatusNow('bnpl_applicant', [{ status: 'active' }, { status: 'defaulted' }])).toBe('defaulted');
    expect(customerStatusNow('bnpl_applicant', [{ status: 'under_review' }])).toBe('bnpl_applicant');
    expect(customerStatusNow('suspended', [{ status: 'active' }])).toBe('suspended');
  });
});
