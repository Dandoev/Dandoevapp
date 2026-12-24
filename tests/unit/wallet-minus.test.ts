import { describe, it, expect, vi, beforeEach } from 'vitest';

// A top-up part-pays what is owed; a slow bank debit never puts more than was owed in a savings plan.
const h = vi.hoisted(() => ({
  wallet: 0, reps: [] as any[], atBank: null as any, owedSavingsCalls: 0,
  txn: null as any, contribution: null as any, goal: null as any,
}));

vi.mock('@/lib/prisma', () => {
  const p: any = {
    repayment: {
      findMany: async () => h.reps.filter((r) => r.status !== 'paid').map((r) => ({ ...r })),
      count: async () => h.reps.filter((r) => r.status !== 'paid').length,
      updateMany: async ({ where, data }: any) => {
        const r = h.reps.find((x) => x.id === where.id);
        if (r.status === 'paid' || r.amountPaid !== where.amountPaid) return { count: 0 };
        r.amountPaid += data.amountPaid.increment; r.status = data.status;
        return { count: 1 };
      },
    },
    loan: { update: async () => ({}) },
    wallet: { findUnique: async () => ({ mainBalance: h.wallet }) },
    paymentTransaction: { findFirst: async (q: any) => (q.where.repaymentId ? h.atBank : h.txn), updateMany: async () => ({ count: 1 }), update: async () => ({}) },
    savingsContribution: {
      findUnique: async () => ({ ...h.contribution }),
      updateMany: async ({ where, data }: any) => {
        if (h.contribution.status !== where.status || h.contribution.amount !== where.amount) return { count: 0 };
        Object.assign(h.contribution, data); return { count: 1 };
      },
    },
    savingsGoal: {
      findUnique: async () => h.goal,
      update: async ({ data }: any) => { h.goal.savedAmount += data.savedAmount.increment; h.goal.missedCount -= data.missedCount?.decrement ?? 0; },
    },
  };
  p.$transaction = async (fn: any) => fn(p);
  return { default: p };
});
vi.mock('@/lib/wallet', () => ({
  creditLockedSavings: async () => {},
  creditMainWallet: async (_t: any, _u: string, n: number) => { h.wallet += n; },
  debitWalletForRepayment: async (_t: any, _u: string, n: number) => { if (h.wallet < n) throw new Error('short'); h.wallet -= n; },
}));
vi.mock('@/lib/savings-owed', () => ({ payOwedSavingsFromWallet: async () => { h.owedSavingsCalls++; return 0; } }));
vi.mock('@/lib/ledger', () => ({ postLedgerEntries: async () => {} }));
vi.mock('@/lib/queue', () => ({ enqueueNotification: async () => 'job' }));
vi.mock('@/lib/customer-notice', () => ({ naira: (n: number) => `₦${n}`, pushNotices: () => {}, saveNotice: async () => {} }));

import { collectFromWallet } from '@/lib/wallet-collect';
import { settleSuccessfulCharge } from '@/lib/payment-settlement';

const rep = (id: string, over = {}) => ({ id, userId: 'u1', loanId: 'l1', installmentNumber: 1, amount: 2000, lateFee: 0, amountPaid: 0, status: 'failed', dueDate: new Date(Date.now() - 86_400_000), loanRelation: { savingsPerDay: 0, repaymentIntervalDays: 7, repaymentDayOfWeek: null }, ...over });

beforeEach(() => Object.assign(h, { wallet: 0, reps: [], atBank: null, owedSavingsCalls: 0 }));

describe('a top-up while in minus', () => {
  it('owes ₦4,000 and tops up ₦2,500: the oldest is paid, ₦500 goes to the next, ₦1,500 stays owed', async () => {
    h.wallet = 2500; h.reps = [rep('a'), rep('b', { status: 'overdue' })];
    expect(await collectFromWallet('u1')).toEqual({ paid: 2500, count: 1 });
    expect(h.reps.map((r) => [r.status, r.amountPaid])).toEqual([['paid', 2000], ['overdue', 500]]);
    expect(h.wallet).toBe(0);
    expect(h.owedSavingsCalls).toBe(1); // owed savings come after the plan payments
  });

  it('owes ₦1,500 and tops up ₦5,000: ₦3,500 is left', async () => {
    h.wallet = 5000; h.reps = [rep('a', { status: 'partial', amountPaid: 500 })];
    await collectFromWallet('u1');
    expect(h.reps[0]).toMatchObject({ status: 'paid', amountPaid: 2000 });
    expect(h.wallet).toBe(3500);
  });

  it('takes no part payment while the bank is still paying it, or for one not due yet', async () => {
    h.wallet = 500; h.reps = [rep('a')]; h.atBank = { id: 't' };
    await collectFromWallet('u1');
    h.atBank = null; h.reps = [rep('b', { status: 'upcoming', dueDate: new Date(Date.now() + 5 * 86_400_000) })];
    await collectFromWallet('u1', { alsoPay: 'b' });
    expect(h.wallet).toBe(500);
  });
});

describe('a slow savings debit that goes through after it became owed', () => {
  it('fills only what was still owed; the rest goes to the wallet', async () => {
    h.txn = { id: 't1', userId: 'u1', provider: 'paystack', metadata: { purpose: 'savings_contribution', goalId: 'g1', contributionRef: 'c1', serviceCharge: 0 } };
    h.contribution = { reference: 'c1', status: 'owed', amount: 1000 }; // ₦1,500 asked; the wallet has paid ₦500 since
    h.goal = { id: 'g1', status: 'active', savedAmount: 1000, missedCount: 1 };
    expect(await settleSuccessfulCharge({ reference: 'r', status: 'success', amount: 150_000 })).toEqual({ applied: true, kind: 'savings' });
    expect(h.contribution).toMatchObject({ status: 'collected', amount: 1000 });
    expect(h.goal).toMatchObject({ savedAmount: 2000, missedCount: 0 });
    expect(h.wallet).toBe(500);
  });
});
