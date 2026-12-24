import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ default: {} }));
vi.mock('@/lib/loan-settings', () => ({ getWalletReserveInstalments: async () => 2 }));
const balance = { main: 50_000, bonus: 0, withdrawable: 50_000 };
vi.mock('@/lib/wallet', () => ({ withdrawableBalance: async () => balance }));

import { keptForPlan, withdrawableWithPlan } from '@/lib/plan-reserve';
import type { TxClient } from '@/lib/prisma-types';

const now = new Date('2026-12-23T12:00:00Z');
const day = (d: number) => new Date(now.getTime() + d * 86_400_000);
const row = (dueIn: number, over: Partial<{ amount: number; amountPaid: number; lateFee: number; status: string }> = {}) =>
  ({ amount: 10_000, amountPaid: 0, lateFee: 0, status: 'upcoming', dueDate: day(dueIn), ...over });

describe('what a plan keeps in the wallet', () => {
  it('the next 2 weekly payments', () => {
    expect(keptForPlan({ status: 'active', monthlyRepayment: 10_000 }, [row(2), row(9), row(16)], 2, now)).toEqual({ kept: 20_000, overdue: 0 });
  });

  it('plus anything overdue, with its late fee, less what was part-paid', () => {
    const r = keptForPlan({ status: 'active', monthlyRepayment: 10_000 }, [row(-5, { status: 'partial', amountPaid: 4_000, lateFee: 200 }), row(2), row(9), row(16)], 2, now);
    expect(r).toEqual({ overdue: 6_200, kept: 26_200 });
  });

  it('paid payments are not counted', () => {
    expect(keptForPlan({ status: 'active', monthlyRepayment: 10_000 }, [row(-5, { status: 'paid', amountPaid: 10_000 }), row(2)], 2, now).kept).toBe(10_000);
  });

  it('no schedule yet (bike not received): N payments of the instalment', () => {
    expect(keptForPlan({ status: 'approved', monthlyRepayment: 7_500 }, [], 2, now)).toEqual({ kept: 15_000, overdue: 0 });
  });

  it('0 kept payments: only what is owed now', () => {
    expect(keptForPlan({ status: 'active', monthlyRepayment: 10_000 }, [row(-1), row(6)], 0, now)).toEqual({ kept: 10_000, overdue: 10_000 });
  });
});

function fakeDb(plans: { id: string; status: string; monthlyRepayment: number }[], rows: (ReturnType<typeof row> & { loanId: string })[], customerStatus = 'registered') {
  return {
    user: { findUnique: async () => ({ customerStatus }) },
    loan: { findMany: async () => plans },
    repayment: {
      findMany: async () => rows.filter((r) => r.status !== 'paid'),
      count: async ({ where }: { where: { loanId: string } }) => rows.filter((r) => r.loanId === where.loanId).length,
    },
  } as unknown as TxClient;
}

describe('withdrawing with a plan open', () => {
  it('no plan: all of it', async () => {
    const w = await withdrawableWithPlan(fakeDb([], []), 'u', now);
    expect(w.withdrawable).toBe(50_000);
    expect(w.note).toBeNull();
  });

  it('suspended customer: nothing, even without a plan', async () => {
    const w = await withdrawableWithPlan(fakeDb([], [], 'suspended'), 'u', now);
    expect(w.withdrawable).toBe(0);
    expect(w.main).toBe(50_000);
    expect(w.blocked).toMatch(/frozen/);
  });

  it('active plan: the wallet less the next 2 payments', async () => {
    const w = await withdrawableWithPlan(fakeDb([{ id: 'L', status: 'active', monthlyRepayment: 10_000 }], [{ ...row(2), loanId: 'L' }, { ...row(9), loanId: 'L' }, { ...row(16), loanId: 'L' }]), 'u', now);
    expect(w.withdrawable).toBe(30_000);
    expect(w.blocked).toBeNull();
    expect(w.note).toContain('next 2 payments');
  });

  it('a bonus counts towards what is kept (it pays instalments too)', async () => {
    balance.bonus = 25_000;
    balance.withdrawable = 25_000;
    const w = await withdrawableWithPlan(fakeDb([{ id: 'L', status: 'active', monthlyRepayment: 10_000 }], [{ ...row(2), loanId: 'L' }, { ...row(9), loanId: 'L' }]), 'u', now);
    expect(w.withdrawable).toBe(25_000); // 50,000 − max(25,000 bonus, 20,000 kept)
    balance.bonus = 0;
    balance.withdrawable = 50_000;
  });

  it('defaulted plan: nothing', async () => {
    const w = await withdrawableWithPlan(fakeDb([{ id: 'L', status: 'defaulted', monthlyRepayment: 10_000 }], [{ ...row(-20), loanId: 'L' }]), 'u', now);
    expect(w.withdrawable).toBe(0);
    expect(w.blocked).toMatch(/default/);
  });

  it('owes more than the wallet: nothing, never negative', async () => {
    const w = await withdrawableWithPlan(fakeDb([{ id: 'L', status: 'active', monthlyRepayment: 30_000 }], [{ ...row(-3, { amount: 60_000 }), loanId: 'L' }]), 'u', now);
    expect(w.withdrawable).toBe(0);
  });
});
