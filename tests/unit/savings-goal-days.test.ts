import { describe, it, expect, vi, beforeEach } from 'vitest';

// The savings calendar for a plan the customer started themselves.
const h = vi.hoisted(() => ({ goal: null as any }));
vi.mock('@/lib/prisma', () => ({ default: {
  savingsGoal: {
    findFirst: async ({ where }: any) => (h.goal && where.id === h.goal.id && where.userId === h.goal.userId ? h.goal : null),
    findMany: async () => [h.goal],
  },
} }));

import { goalDays, goalsFor, goalSavingsDays } from '@/lib/savings-goals';

const at = (d: number, month = 11) => new Date(Date.UTC(2026, month, d, 9));
const row = (d: number, status: string, amount = 1000, part = '') => ({ reference: `SAVE-abcdef12-2026-12-${String(d).padStart(2, '0')}${part}`, status, amount, createdAt: at(20) });
beforeEach(() => {
  h.goal = {
    id: 'g1', userId: 'u1', amount: 1000, intervalDays: 1, interestRatePercent: 0, savedAmount: 1400, status: 'active', nextDueAt: at(19), releaseDate: at(21),
    contributions: [row(14, 'collected'), row(15, 'missed'), row(16, 'owed', 600), row(16, 'collected', 400, '-W1234abcd'), row(17, 'pending')],
  };
});

describe('own savings plan days', () => {
  it('goes by the due day, and a day partly paid is still missed', () => {
    expect(goalDays(h.goal, h.goal.contributions).map((d) => [d.date.slice(8), d.status, d.amount])).toEqual([
      ['14', 'collected', 1000], ['15', 'missed', 1000], ['16', 'missed', 1000], ['17', 'pending', 1000],
      ['19', 'pending', 1000], ['20', 'pending', 1000], ['21', 'pending', 1000],
    ]);
  });

  it('a stopped plan has no days to come, and a weekly one only its own days', () => {
    expect(goalDays({ ...h.goal, status: 'stopped' }, [])).toEqual([]);
    expect(goalDays({ ...h.goal, intervalDays: 7, releaseDate: at(10, 12) }, []).map((d) => d.date)).toEqual(['2026-12-19', '2026-12-26', '2027-01-02', '2027-01-09']);
  });

  it('counts the days, and only owed ones are still to be collected', async () => {
    const [g] = await goalsFor('u1');
    expect(g.days).toEqual({ collected: 1, missed: 2, pending: 4, total: 7, owed: 1, owedAmount: 600 });
  });

  it('gives one month with the first and last day, to the owner only', async () => {
    h.goal.releaseDate = at(5, 12);
    const jan = await goalSavingsDays('u1', 'g1', new Date(Date.UTC(2027, 0, 1)), new Date(Date.UTC(2027, 1, 1)));
    expect(jan).toMatchObject({ firstDay: '2026-12-14', lastDay: '2027-01-05' });
    expect(jan?.days).toHaveLength(5);
    expect(await goalSavingsDays('someone-else', 'g1', at(1), at(31))).toBeNull();
  });
});
