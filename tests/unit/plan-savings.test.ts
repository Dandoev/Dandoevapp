import { describe, it, expect, vi, beforeEach } from 'vitest';

// Savings shown in both apps: a plan in default keeps showing them, and the calendar follows the payments.
const h = vi.hoisted(() => ({ loan: null as any, reps: [] as any[], goals: [] as any[], old: [] as any[] }));
vi.mock('@/lib/prisma', () => ({ default: {
  loan: { findFirst: async ({ where }: any) => (h.loan && where.status.in.includes(h.loan.status) ? { ...h.loan, repayments: h.reps.slice(-1) } : null) },
  dailySaving: { groupBy: async () => h.old },
  repayment: {
    groupBy: async () => [...new Set(h.reps.map((r) => r.status))].map((status) => ({ status, _count: { _all: h.reps.filter((r) => r.status === status).length } })),
    findMany: async ({ where }: any) => h.reps.filter((r) => r.dueDate >= where.dueDate.gte && r.dueDate < where.dueDate.lt),
    aggregate: async () => ({ _min: { dueDate: h.reps[0]?.dueDate ?? null }, _max: { dueDate: h.reps.at(-1)?.dueDate ?? null } }),
  },
  systemConfig: { findUnique: async () => ({ value: '{"type":"daily"}' }) },
} }));
vi.mock('@/lib/wallet', () => ({ ensureWallet: async () => ({ lockedSaving: h.loan ? 2000 : 0 }) }));
vi.mock('@/lib/savings-goals', () => ({ goalsFor: async () => h.goals }));

import { planSavingsDays, savingsOverview } from '@/lib/plan-savings';

const rep = (d: number, status: string) => ({ dueDate: new Date(Date.UTC(2026, 11, d)), status });
beforeEach(() => Object.assign(h, {
  loan: { id: 'l1', status: 'defaulted', savingsPerDay: 1000, repaymentIntervalDays: 1, repaymentDayOfWeek: null },
  reps: [rep(14, 'paid'), rep(15, 'paid'), rep(16, 'overdue'), rep(17, 'failed'), rep(18, 'upcoming')], goals: [], old: [],
}));

describe('savings overview', () => {
  it('a plan in default still shows its days, daily amount and unlock date', async () => {
    const s = await savingsOverview('u1');
    expect(s.plan).toMatchObject({ saved: 2000, perDay: 1000, loanStatus: 'defaulted', savingsPlan: { type: 'daily' }, days: { collected: 2, missed: 2, pending: 1, total: 5 } });
    expect(s.plan.lockedUntil).toEqual(new Date(Date.UTC(2026, 11, 18)));
  });

  it('a plan without savings in its payments shows no savings days', async () => {
    h.loan.savingsPerDay = 0;
    const s = await savingsOverview('u1');
    expect(s.plan).toMatchObject({ perDay: 0, days: { collected: 0, missed: 0, pending: 0, total: 0 } });
  });

  it('own savings plans count without a bike plan; released ones do not', async () => {
    h.loan = null; h.reps = [];
    h.goals = [{ status: 'active', savedAmount: 3015.23 }, { status: 'released', savedAmount: 900 }];
    const s = await savingsOverview('u1');
    expect(s).toMatchObject({ total: 3015.23, ownSaved: 3015.23, plan: { saved: 0, loanStatus: null } });
    expect(s.own).toHaveLength(1);
  });

  it('the calendar shows each payment day as saved, missed or to come', async () => {
    const m = await planSavingsDays('u1', new Date(Date.UTC(2026, 11, 1)), new Date(Date.UTC(2027, 0, 1)));
    expect(m?.days.map((d) => d.status)).toEqual(['collected', 'collected', 'missed', 'missed', 'pending']);
    expect(m).toMatchObject({ firstDay: '2026-12-14', lastDay: '2026-12-18' });
    h.loan.savingsPerDay = 0;
    expect(await planSavingsDays('u1', new Date(0), new Date())).toBeNull();
  });
});
