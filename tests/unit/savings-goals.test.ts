import { describe, it, expect, vi, beforeEach } from 'vitest';

// In-memory stand-ins for the tables the savings plans use (hoisted: the mocks need them).
const { db, client, clock } = vi.hoisted(() => {
  const clock = { now: new Date('2026-12-18T08:00:00Z') };
  const db = {
    wallet: { id: 'w1', mainBalance: 0 },
    bonus: 0,
    goals: [] as any[],
    contributions: [] as any[],
    ledger: [] as any[],
    notices: [] as any[],
    mandates: [] as any[],
    txns: [] as any[],
    debits: [] as any[],
    /** What the next bank debit answers: success | pending | failed. */
    bankAnswer: 'success' as string,
    bikePlan: null as any,
  };
  const matches = (g: any, where: any): boolean => Object.entries(where).every(([k, v]: [string, any]) => {
    if (k === 'goal') return matches(db.goals.find((x) => x.id === g.goalId), v);
    if (v && typeof v === 'object' && !(v instanceof Date)) {
      if ('in' in v) return v.in.includes(g[k]);
      if ('lte' in v) return g[k] <= v.lte;
      if ('gt' in v) return g[k] > v.gt;
      return true;
    }
    return v instanceof Date ? g[k]?.getTime() === v.getTime() : g[k] === v;
  });
  const client: any = {
    savingsGoal: {
      count: async ({ where }: any) => db.goals.filter((g) => matches(g, where)).length,
      create: async ({ data }: any) => { const g = { id: `g${db.goals.length + 1}`, savedAmount: 0, interestPaid: 0, status: 'active', missedCount: 0, startDate: new Date(), ...data }; db.goals.push(g); return g; },
      findUnique: async ({ where, include }: any) => {
        const g = db.goals.find((x) => x.id === where.id);
        if (!g) return null;
        return include?.contributions ? { ...g, contributions: db.contributions.filter((c) => c.goalId === g.id && c.status === 'collected') } : { ...g };
      },
      findMany: async ({ where }: any) => db.goals.filter((g) => matches(g, where)).map((g) => ({ ...g })),
      updateMany: async ({ where, data }: any) => {
        const hit = db.goals.filter((g) => matches(g, where));
        hit.forEach((g) => Object.assign(g, data));
        return { count: hit.length };
      },
      update: async ({ where, data }: any) => {
        const g = db.goals.find((x) => x.id === where.id);
        for (const [k, v] of Object.entries<any>(data)) g[k] = v && typeof v === 'object' && ('increment' in v || 'decrement' in v) ? Number(g[k]) + (v.increment ?? -v.decrement) : v;
        return g;
      },
    },
    savingsContribution: {
      create: async ({ data }: any) => { db.contributions.push({ createdAt: new Date(clock.now), ...data }); return data; },
      updateMany: async ({ where, data }: any) => {
        const hit = db.contributions.filter((c) => matches(c, where));
        hit.forEach((c) => Object.assign(c, data));
        return { count: hit.length };
      },
      findUnique: async ({ where }: any) => { const c = db.contributions.find((x) => x.reference === where.reference); return c ? { ...c } : null; },
      findMany: async ({ where }: any) => db.contributions
        .filter((c) => matches(c, where)).sort((a, b) => a.reference.localeCompare(b.reference))
        .map((c) => ({ ...c, goal: { ...db.goals.find((g) => g.id === c.goalId) } })),
    },
    user: { findUnique: async ({ where }: any) => ({ id: where.id, email: 'u1@example.com' }) },
    debitMandate: { findMany: async () => db.mandates.filter((m) => m.status === 'ready') },
    loan: { findFirst: async () => (db.bikePlan ? { id: 'loan1' } : null) },
    systemConfig: { findUnique: async ({ where }: any) => (where.key.startsWith('loan_savings_plan:') && db.bikePlan ? { value: JSON.stringify(db.bikePlan) } : null) },
    paymentTransaction: {
      create: async ({ data }: any) => { const t = { id: `t${db.txns.length + 1}`, createdAt: new Date(clock.now), ...data }; db.txns.push(t); return t; },
      update: async ({ where, data }: any) => { const t = db.txns.find((x) => x.id === where.id); Object.assign(t, data); return t; },
      findMany: async ({ where }: any) => db.txns.filter((t) => t.metadata?.contributionRef === where.metadata.equals && (!where.status || (t.status === where.status && t.createdAt >= where.createdAt.gte))),
    },
    wallet: {
      updateMany: async ({ where, data }: any) => {
        if (db.wallet.mainBalance < where.mainBalance.gte) return { count: 0 };
        db.wallet.mainBalance -= data.mainBalance.decrement;
        return { count: 1 };
      },
      update: async ({ data }: any) => { db.wallet.mainBalance += data.mainBalance.increment; return db.wallet; },
    },
    $transaction: async (fn: any) => fn(client),
  };

  return { db, client, clock };
});


vi.mock('@/lib/prisma', () => ({ default: client }));
vi.mock('@/lib/ledger', () => ({ postLedgerEntries: async (_tx: any, entries: any[]) => { db.ledger.push(...entries); } }));
vi.mock('@/lib/wallet', () => ({
  ensureWallet: async () => db.wallet,
  withdrawableBalance: async () => ({ main: db.wallet.mainBalance, bonus: db.bonus, withdrawable: db.wallet.mainBalance - db.bonus }),
}));
vi.mock('@/lib/loan-settings', () => ({
  getLoanTerms: async () => ({ savingsPlans: { daily: { interestRatePercent: 1.5, defaultAmount: 1000 }, weekly: { interestRatePercent: 1.2, defaultAmount: 5000 }, monthly: { interestRatePercent: 1, defaultAmount: 20000 }, custom: { interestRatePercent: 1.5, defaultAmount: 500 } } }),
}));
vi.mock('@/lib/direct-debit', () => ({
  userMandates: async () => db.mandates,
  isWorkingMandate: (m: any) => ['approved', 'ready'].includes(m.status),
}));
vi.mock('@/lib/paystack-direct-debit', () => ({
  DIRECT_DEBIT_SERVICE_CHARGE: 50,
  PAYSTACK_DEBIT_PREFIX: 'DDP',
  PaystackDebitError: class extends Error { status = 400; },
  debitOutcome: (s: string) => (s === 'success' ? 'success' : s === 'pending' ? 'pending' : 'failed'),
  chargeAuthorization: async (input: any) => { db.debits.push(input); return { status: db.bankAnswer, amount: input.amountNaira * 100 }; },
}));
vi.mock('@/lib/mono-direct-debit', () => ({ MONO_MIN_DEBIT: 200, monoPaymentReference: (p: string) => `${p}-${Math.random().toString(36).slice(2)}`, debitMandate: async () => ({ status: 'failed' }) }));
// Settlement is tested on its own: here the debit's amount just goes into the plan.
vi.mock('@/lib/payment-settlement', () => ({
  settleSuccessfulCharge: async ({ reference }: any) => {
    const t = db.txns.find((x) => x.providerRef === reference);
    t.status = 'success';
    const c = db.contributions.find((x) => x.reference === t.metadata.contributionRef);
    c.status = 'collected';
    const g = db.goals.find((x) => x.id === t.metadata.goalId);
    g.savedAmount += Number(t.amount) - t.metadata.serviceCharge;
    return { applied: true, kind: 'savings' };
  },
}));
vi.mock('@/lib/collection-service', () => ({
  checkPaystackDebit: async (t: any) => {
    const state = db.bankAnswer === 'pending' ? 'pending' : 'failed';
    db.txns.find((x) => x.id === t.id).status = state;
    return state;
  },
}));
vi.mock('@/lib/queue', () => ({ enqueueNotification: async (n: any) => { db.notices.push(n); return 'job'; } }));

import { payOwedSavingsFromWallet } from '@/lib/savings-owed';
import { interestOn, runSavingsGoals, startGoal, stopGoal, switchGoalToBank } from '@/lib/savings-goals';

const DAY = 86_400_000;

describe('savings plans', () => {
  beforeEach(() => {
    Object.assign(db, { wallet: { id: 'w1', mainBalance: 0 }, bonus: 0, goals: [], contributions: [], ledger: [], notices: [], mandates: [], txns: [], debits: [], bankAnswer: 'success', bikePlan: null });
    clock.now = new Date('2026-12-18T08:00:00Z');
    vi.useFakeTimers();
    vi.setSystemTime(clock.now);
  });

  it('takes the first saving from the wallet when the plan starts', async () => {
    db.wallet.mainBalance = 5000;
    const g = await startGoal('u1', { frequency: 'daily', amount: 1000, releaseDate: new Date(clock.now.getTime() + 31 * DAY).toISOString() });
    expect(g?.savedAmount).toBe(1000);
    expect(db.wallet.mainBalance).toBe(4000);
    expect(db.contributions).toHaveLength(1);
    expect(db.ledger.map((e) => e.account)).toEqual(['wallet_main:u1', `savings_goal:${g!.id}`]);
  });

  it('refuses a release date less than a month away, and amounts under ₦100', async () => {
    await expect(startGoal('u1', { frequency: 'daily', amount: 1000, releaseDate: new Date(clock.now.getTime() + 5 * DAY).toISOString() })).rejects.toThrow(/at least a month/);
    await expect(startGoal('u1', { frequency: 'daily', amount: 50, releaseDate: new Date(clock.now.getTime() + 40 * DAY).toISOString() })).rejects.toThrow(/smallest/);
  });

  it("saves each due day, takes what the wallet has when it is short and owes the rest, and doesn't save twice in a day", async () => {
    db.wallet.mainBalance = 1500;
    await startGoal('u1', { frequency: 'daily', amount: 1000, releaseDate: new Date(clock.now.getTime() + 40 * DAY).toISOString() });
    expect(db.wallet.mainBalance).toBe(500);

    clock.now = new Date(clock.now.getTime() + DAY); vi.setSystemTime(clock.now);
    expect(await runSavingsGoals(clock.now)).toEqual({ collected: 0, missed: 1, released: 0, resolved: 0 });
    expect(db.notices.at(-1)?.message).toMatch(/took ₦500.*₦500 is still owed.*minus/);
    expect(db.wallet.mainBalance).toBe(0);
    expect(db.goals[0]).toMatchObject({ savedAmount: 1500, missedCount: 1 }); // only money received is saved

    db.wallet.mainBalance += 2000;
    clock.now = new Date(clock.now.getTime() + DAY); vi.setSystemTime(clock.now);
    expect((await runSavingsGoals(clock.now)).collected).toBe(2); // yesterday's ₦500, then today's ₦1,000
    expect((await runSavingsGoals(clock.now)).collected).toBe(0); // same day again: nothing
    expect(db.wallet.mainBalance).toBe(500);
    expect(db.goals[0].savedAmount).toBe(3000);
    expect(db.goals[0].missedCount).toBe(0);
  });

  it("bonus money can't be saved", async () => {
    db.wallet.mainBalance = 1000;
    db.bonus = 1000;
    const g = await startGoal('u1', { frequency: 'daily', amount: 1000, releaseDate: new Date(clock.now.getTime() + 40 * DAY).toISOString() });
    expect(g?.savedAmount).toBe(0);
    expect(db.wallet.mainBalance).toBe(1000);
  });

  it('pays everything back with interest on the release date, once', async () => {
    db.wallet.mainBalance = 10_000;
    const release = new Date(clock.now.getTime() + 30 * DAY);
    const g = await startGoal('u1', { frequency: 'weekly', amount: 2000, releaseDate: release.toISOString() });
    expect(db.wallet.mainBalance).toBe(8000);

    // The daily run every day until the release date: saves on days 7, 14, 21 and 28.
    const start = clock.now.getTime();
    for (let d = 1; d <= 29; d++) { clock.now = new Date(start + d * DAY); vi.setSystemTime(clock.now); await runSavingsGoals(clock.now); }
    expect(db.goals[0].savedAmount).toBe(10_000);
    expect(db.wallet.mainBalance).toBe(0);

    clock.now = new Date(release.getTime() + 60_000); vi.setSystemTime(clock.now);
    const r = await runSavingsGoals(clock.now);
    expect(r.released).toBe(1);
    const goal = db.goals.find((x) => x.id === g!.id);
    expect(goal.status).toBe('released');
    // 5 weekly savings of ₦2,000 (days 0, 7, 14, 21, 28), interest 1.2%/month pro rata
    expect(goal.savedAmount).toBe(10_000);
    const expected = interestOn(db.contributions.filter((c) => c.status === 'collected'), 1.2, release);
    expect(goal.interestPaid).toBe(expected);
    expect(expected).toBeGreaterThan(0);
    expect(db.wallet.mainBalance).toBeCloseTo(10_000 + expected, 2);
    expect(db.ledger.some((e) => e.account === 'expense:savings_interest')).toBe(true);
    expect((await runSavingsGoals(clock.now)).released).toBe(0);
  });

  it('stopping keeps the money locked until the release date', async () => {
    db.wallet.mainBalance = 3000;
    const g = await startGoal('u1', { frequency: 'daily', amount: 1000, releaseDate: new Date(clock.now.getTime() + 35 * DAY).toISOString() });
    await stopGoal('u1', g!.id);
    clock.now = new Date(clock.now.getTime() + DAY); vi.setSystemTime(clock.now);
    expect(await runSavingsGoals(clock.now)).toEqual({ collected: 0, missed: 0, released: 0, resolved: 0 });
    expect(db.wallet.mainBalance).toBe(2000);
    expect(db.goals[0].status).toBe('stopped');
  });

  it('locks the plan in: no second plan, and none beside a bike plan savings plan', async () => {
    db.wallet.mainBalance = 5000;
    const release = new Date(clock.now.getTime() + 40 * DAY).toISOString();
    await startGoal('u1', { frequency: 'daily', amount: 1000, releaseDate: release });
    await expect(startGoal('u1', { frequency: 'weekly', amount: 2000, releaseDate: release })).rejects.toThrow(/locked/);

    Object.assign(db, { goals: [], bikePlan: { type: 'daily', intervalLabel: 'Every day', amountPerContribution: 500 } });
    await expect(startGoal('u1', { frequency: 'daily', amount: 1000, releaseDate: release })).rejects.toThrow(/bike plan/);
  });

  describe('paid from the bank', () => {
    const release = () => new Date(clock.now.getTime() + 40 * DAY).toISOString();
    const ready = { id: 'm1', provider: 'paystack', status: 'ready', readyToDebit: true, authorizationCode: 'AUTH_1' };

    it('an existing plan on the wallet can move to the bank (and only that way)', async () => {
      db.wallet.mainBalance = 5000;
      const g = await startGoal('u1', { frequency: 'daily', amount: 1000, releaseDate: release() });
      await expect(switchGoalToBank('u1', g!.id)).rejects.toThrow(/Link your bank/);
      db.mandates = [ready];
      expect((await switchGoalToBank('u1', g!.id))?.source).toBe('bank');
      await expect(switchGoalToBank('u1', g!.id)).rejects.toThrow(/not running from your wallet/);

      clock.now = new Date(clock.now.getTime() + DAY); vi.setSystemTime(clock.now);
      await runSavingsGoals(clock.now);
      expect(db.debits).toHaveLength(0); // the wallet still pays first
      expect(db.wallet.mainBalance).toBe(3000);
    });

    it('needs a linked bank account', async () => {
      await expect(startGoal('u1', { frequency: 'daily', amount: 1000, releaseDate: release(), source: 'bank' })).rejects.toThrow(/Link your bank/);
    });

    it('a full wallet pays all of it: the bank is not touched', async () => {
      db.mandates = [ready];
      db.wallet.mainBalance = 5000;
      await startGoal('u1', { frequency: 'daily', amount: 2000, releaseDate: release(), source: 'bank' });
      expect(db.debits).toHaveLength(0);
      expect(db.wallet.mainBalance).toBe(3000);
    });

    it('₦500 in the wallet, ₦2,000 due: ₦500 from the wallet and ₦1,500 from the bank', async () => {
      db.mandates = [ready];
      db.wallet.mainBalance = 500;
      const g = await startGoal('u1', { frequency: 'daily', amount: 2000, releaseDate: release(), source: 'bank' });
      expect(db.debits.map((d) => d.amountNaira)).toEqual([1500]);
      expect(db.wallet.mainBalance).toBe(0);
      expect(g?.savedAmount).toBe(2000);
      expect(db.contributions.map((c) => [c.status, c.amount])).toEqual([['collected', 1500], ['collected', 500]]);
    });

    it('a wallet-only plan never debits the bank', async () => {
      db.mandates = [ready];
      await startGoal('u1', { frequency: 'daily', amount: 2000, releaseDate: release(), source: 'wallet' });
      expect(db.debits).toHaveLength(0);
      expect(db.contributions[0].status).toBe('owed');
    });

    it('missed days add up; the bank is asked once per run while it refuses; a top-up clears them oldest first', async () => {
      db.mandates = [ready];
      db.bankAnswer = 'failed';
      db.wallet.mainBalance = 500;
      await startGoal('u1', { frequency: 'daily', amount: 2000, releaseDate: release(), source: 'bank' });
      const owed = () => db.contributions.filter((c) => c.status === 'owed').map((c) => c.amount);
      expect(owed()).toEqual([1500]);
      clock.now = new Date(clock.now.getTime() + DAY); vi.setSystemTime(clock.now);
      await runSavingsGoals(clock.now);
      expect(owed()).toEqual([1500, 2000]); // −₦3,500
      expect(db.debits).toHaveLength(2); // one refusal each day, not one per owed saving
      expect(db.goals[0].missedCount).toBe(2);
      await runSavingsGoals(clock.now); // "Collect now" the same day: not asked again for the same one
      expect(db.debits.filter((d) => d.amountNaira === 1500)).toHaveLength(2);

      db.wallet.mainBalance = 2000;
      expect(await payOwedSavingsFromWallet('u1')).toBe(2000);
      expect(owed()).toEqual([1500]);
      db.wallet.mainBalance = 5000;
      await payOwedSavingsFromWallet('u1');
      expect(owed()).toEqual([]);
      expect(db.wallet.mainBalance).toBe(3500);
      expect(db.goals[0]).toMatchObject({ savedAmount: 4000, missedCount: 0 });
    });

    it('nothing is owed once staff stop the plan', async () => {
      const g = await startGoal('u1', { frequency: 'daily', amount: 2000, releaseDate: release() });
      await stopGoal('u1', g!.id);
      expect(db.contributions[0].status).toBe('missed');
    });

    it('an empty wallet: all of it from the bank, with no service charge unless the admin turns it on', async () => {
      db.mandates = [ready];
      db.wallet.mainBalance = 0;
      const g = await startGoal('u1', { frequency: 'daily', amount: 1000, releaseDate: release(), source: 'bank' });
      expect(g?.source).toBe('bank');
      expect(db.debits).toEqual([expect.objectContaining({ authorizationCode: 'AUTH_1', amountNaira: 1000 })]);
      expect(g?.savedAmount).toBe(1000);
      expect(db.wallet.mainBalance).toBe(0);
      expect(db.contributions[0].status).toBe('collected');
    });

    it('owed when the wallet and the bank are both short', async () => {
      db.mandates = [ready];
      db.bankAnswer = 'failed';
      db.wallet.mainBalance = 1000;
      const g = await startGoal('u1', { frequency: 'daily', amount: 1000, releaseDate: release(), source: 'bank' });
      expect(g?.savedAmount).toBe(1000);
      expect(db.wallet.mainBalance).toBe(0);

      clock.now = new Date(clock.now.getTime() + DAY); vi.setSystemTime(clock.now);
      expect((await runSavingsGoals(clock.now)).missed).toBe(1);
      expect(db.notices.at(-1)?.message).toMatch(/wallet and bank didn't have enough/);
    });

    it('a debit still processing waits; once it fails, the wallet pays it', async () => {
      db.mandates = [ready];
      db.bankAnswer = 'pending';
      await startGoal('u1', { frequency: 'daily', amount: 1000, releaseDate: release(), source: 'bank' });
      expect(db.contributions[0].status).toBe('pending');
      db.wallet.mainBalance = 1000; // topped up while the bank is working on it

      clock.now = new Date(clock.now.getTime() + 60 * 60_000); vi.setSystemTime(clock.now);
      expect((await runSavingsGoals(clock.now)).resolved).toBe(0); // the bank is still working on it

      db.bankAnswer = 'failed';
      clock.now = new Date(clock.now.getTime() + 60 * 60_000); vi.setSystemTime(clock.now);
      expect((await runSavingsGoals(clock.now)).resolved).toBe(1);
      expect(db.contributions[0].status).toBe('collected');
      expect(db.wallet.mainBalance).toBe(0);
      expect(db.goals[0].savedAmount).toBe(1000);
    });
  });

  it('interest is contribution × monthly rate × days saved ÷ 30', () => {
    const t0 = new Date('2026-01-01T00:00:00Z');
    expect(interestOn([{ amount: 1000, createdAt: t0 }], 1.5, new Date(t0.getTime() + 30 * DAY))).toBe(15);
  });
});
