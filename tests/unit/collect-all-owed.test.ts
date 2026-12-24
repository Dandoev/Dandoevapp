import { describe, it, expect, vi, beforeEach } from 'vitest';

// The daily run takes everything owed, oldest first: wallet as far as it goes, then the bank.
const h = vi.hoisted(() => ({
  wallet: 0,
  reps: [] as Record<string, any>[],
  query: null as any,
  mandates: [] as Record<string, unknown>[],
  debits: [] as number[],
  told: [] as Record<string, any>[],
}));

vi.mock('@/lib/prisma', () => {
  const p: any = {
    repayment: {
      findMany: async (q: any) => {
        h.query = q;
        return h.reps.filter((r) => q.where.status.in.includes(r.status))
          .map((r) => ({ ...r, loanRelation: { savingsPerDay: 0, repaymentIntervalDays: 1, repaymentDayOfWeek: null, user: { id: 'u1', firstName: 'Ada', lastName: 'Obi', email: 'r@x', paystackAuthCode: null, wallet: { mainBalance: h.wallet } } } }));
      },
      updateMany: async ({ where, data }: any) => { const r = h.reps.find((x) => x.id === where.id)!; if (where.amountPaid !== undefined && where.amountPaid !== r.amountPaid) return { count: 0 }; r.status = data.status; r.amountPaid += data.amountPaid.increment; return { count: 1 }; },
      update: async ({ where, data }: any) => { Object.assign(h.reps.find((r) => r.id === where.id)!, data); return {}; },
    },
    wallet: { findUnique: async () => ({ mainBalance: h.wallet }) },
    paymentTransaction: {
      findFirst: async () => null,
      findMany: async () => [],
      create: async ({ data }: any) => ({ id: `t-${data.repaymentId}`, ...data }),
      update: async () => ({}),
    },
    debitMandate: { findMany: async () => h.mandates },
  };
  p.$transaction = async (fn: any) => fn(p);
  return { default: p };
});
vi.mock('@/lib/wallet', () => ({
  lockSavings: async () => {}, creditLockedSavings: async () => {},
  debitWalletForRepayment: async (_tx: any, _u: string, amount: number) => {
    if (h.wallet < amount) throw new Error('Insufficient funds in wallet for repayment');
    h.wallet -= amount;
  },
}));
vi.mock('@/lib/paystack-direct-debit', async (orig) => ({
  ...(await orig<typeof import('@/lib/paystack-direct-debit')>()),
  chargeAuthorization: async (i: any) => { h.debits.push(i.amountNaira); return { status: 'pending' }; },
}));
vi.mock('@/lib/payment-settlement', () => ({ settleSuccessfulCharge: async () => ({ applied: true }) }));
vi.mock('@/lib/paystack', () => ({ chargePaystackAuthorization: async () => ({ status: 'failed' }) }));
vi.mock('@/lib/mono-direct-debit', () => ({ debitMandate: async () => ({}), monoPaymentReference: (p: string) => `${p}REF`, MONO_MIN_DEBIT: 200 }));
vi.mock('@/lib/mandate-service', () => ({ refreshMandate: async () => null }));
vi.mock('@/lib/queue', () => ({ enqueueNotification: async (n: any) => { h.told.push(n); return 'job'; } }));
vi.mock('@/lib/paystack-balance', () => ({ alertFinance: async () => null }));
vi.mock('@/lib/loan-settings', () => ({ getLoanTerms: async () => ({ collectionRetries: 3 }) }));
vi.mock('@/lib/logger', () => { const l: any = { info: () => {}, warn: () => {}, error: () => {} }; l.child = () => l; return { default: l }; });

import { runRepaymentCollectionSweep } from '@/lib/collection-service';

const rep = (n: number, retryCount: number, status = 'failed') => ({
  id: `r${n}`, installmentNumber: n, amount: 2812, lateFee: 0, amountPaid: 0, retryCount, status, userId: 'u1', loanId: 'l1', dueDate: new Date(Date.UTC(2026, 11, 13 + n)),
});
const statuses = () => h.reps.map((r) => r.status);

beforeEach(() => {
  h.reps = [rep(5, 3), rep(6, 3), rep(7, 2), rep(8, 0, 'upcoming')];
  h.wallet = 0; h.mandates = []; h.debits = []; h.told = [];
});

describe('collecting everything owed in one run', () => {
  it('takes all four from the wallet when it covers them, including ones already tried 3 times', async () => {
    h.wallet = 11248;
    expect(await runRepaymentCollectionSweep()).toEqual({ successCount: 4, failCount: 0 });
    expect(statuses()).toEqual(['paid', 'paid', 'paid', 'paid']);
    expect(h.wallet).toBe(0);
    expect(h.query.orderBy[0]).toEqual({ dueDate: 'asc' });
  });

  it('when the wallet runs out part-way, the rest goes to the bank in the same run', async () => {
    h.wallet = 3000; // enough for one
    h.mandates = [{ id: 'm1', provider: 'paystack', authorizationCode: 'AUTH', monoMandateId: null }];
    await runRepaymentCollectionSweep();
    expect(statuses()[0]).toBe('paid');
    // The ₦188 left goes towards the second; the bank is asked for only the rest (+ ₦50 charge).
    expect(h.debits).toEqual([2624 + 50, 2812 + 50, 2812 + 50]);
    expect(h.reps[1]).toMatchObject({ status: 'partial', amountPaid: 188 });
    expect(h.wallet).toBe(0);
  });

  it('with no money and no bank link: one message with everything owed, and none once all are past the message limit', async () => {
    expect(await runRepaymentCollectionSweep()).toEqual({ successCount: 0, failCount: 4 });
    const failed = h.told.filter((n) => n.type === 'payment_failed');
    expect(failed).toHaveLength(1);
    expect(failed[0].message).toContain('₦11,248');
    expect(failed[0].message).toContain('4 payments');
    expect(failed[0].message).toContain('minus');
    h.told = [];
    h.reps = [rep(5, 3), rep(6, 5)];
    await runRepaymentCollectionSweep();
    expect(h.told.filter((n) => n.type === 'payment_failed')).toHaveLength(0);
  });
});
