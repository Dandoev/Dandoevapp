import { describe, it, expect, vi } from 'vitest';

const { sent, reps } = vi.hoisted(() => {
  const user = { id: 'u1', firstName: 'Chisom', lastName: 'U', email: 'c@x', paystackAuthCode: null, wallet: { mainBalance: 1564 } };
  const loanRelation = { user, savingsPerDay: 0, repaymentIntervalDays: 1, repaymentDayOfWeek: null };
  const reps = [
    { id: 'r4', installmentNumber: 4, amount: 2812, lateFee: 0, amountPaid: 0, retryCount: 1, status: 'failed', userId: 'u1', loanId: 'l1', loanRelation },
    { id: 'r5', installmentNumber: 5, amount: 2812, lateFee: 0, amountPaid: 0, retryCount: 0, status: 'upcoming', userId: 'u1', loanId: 'l1', loanRelation },
  ];
  return { sent: [] as any[], reps };
});

vi.mock('@/lib/prisma', () => ({
  default: {
    repayment: { findMany: async () => reps, update: async () => ({}) },
    paymentTransaction: { findFirst: async () => null, findMany: async () => [], count: async () => 0 },
    wallet: { findUnique: async () => ({ mainBalance: 1564 }) },
    debitMandate: { findFirst: async () => null, findMany: async () => [] },
  },
}));
vi.mock('@/lib/queue', () => ({ enqueueNotification: async (n: any) => { sent.push(n); return 'job'; } }));
vi.mock('@/lib/loan-settings', () => ({ getLoanTerms: async () => ({ collectionRetries: 3 }) }));
vi.mock('@/lib/paystack-balance', () => ({ alertFinance: async (...a: any[]) => { sent.push({ admin: true, a }); } }));

import { runRepaymentCollectionSweep } from '@/lib/collection-service';

describe('missed payments', () => {
  it('sends the customer one message for all their missed payments', async () => {
    const r = await runRepaymentCollectionSweep(new Date('2026-12-18T08:00:00Z'));
    expect(r).toEqual({ successCount: 0, failCount: 2 });
    const toCustomer = sent.filter((n) => !n.admin && n.type === 'payment_failed');
    expect(toCustomer).toHaveLength(1);
    expect(toCustomer[0].message).toContain('₦5,624');
    expect(toCustomer[0].message).toContain('2 payments');
    expect(sent.filter((n) => n.admin)).toHaveLength(1); // one admin alert listing both
  });
});
