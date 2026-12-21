import { describe, it, expect, vi, beforeEach } from 'vitest';

// Collection with several bank accounts on Paystack direct debit: wallet first, then each
// account in turn, then the card; a pending debit is waited for (or checked with Paystack).
const h = vi.hoisted(() => ({
  charges: [] as { authorizationCode: string; amountNaira: number }[],
  chargeAnswers: [] as (Record<string, unknown> | Error)[],
  verifyAnswer: null as Record<string, unknown> | Error | null,
  settled: [] as Record<string, unknown>[],
  txns: [] as Record<string, any>[],
  inFlight: null as Record<string, unknown> | null,
  failedToday: [] as Record<string, unknown>[],
  mandates: [] as Record<string, unknown>[],
  cardCharged: 0,
}));

vi.mock('@/lib/prisma', () => ({
  default: {
    paymentTransaction: {
      findFirst: async () => h.inFlight,
      findMany: async () => h.failedToday,
      create: async ({ data }: any) => { const t = { id: `t${h.txns.length + 1}`, ...data }; h.txns.push(t); return t; },
      update: async ({ where, data }: any) => { const t = h.txns.find((x) => x.id === where.id) ?? h.inFlight; Object.assign(t ?? {}, data); return t; },
    },
    debitMandate: { findMany: async () => h.mandates },
    repayment: { update: async () => ({}) },
  },
}));
vi.mock('@/lib/paystack-direct-debit', async (orig) => {
  const real = await orig<typeof import('@/lib/paystack-direct-debit')>();
  return {
    ...real,
    chargeAuthorization: async (input: any) => {
      h.charges.push({ authorizationCode: input.authorizationCode, amountNaira: input.amountNaira });
      const next = h.chargeAnswers.shift() ?? { status: 'failed', gateway_response: 'Declined' };
      if (next instanceof Error) throw next;
      return next;
    },
    verifyDebit: async () => {
      if (h.verifyAnswer instanceof Error) throw h.verifyAnswer;
      return h.verifyAnswer;
    },
  };
});
vi.mock('@/lib/payment-settlement', () => ({ settleSuccessfulCharge: async (c: any) => { h.settled.push(c); return { applied: true, kind: 'repayment' }; } }));
vi.mock('@/lib/paystack', () => ({ chargePaystackAuthorization: async () => { h.cardCharged++; return { status: 'failed' }; } }));
vi.mock('@/lib/mono-direct-debit', () => ({ debitMandate: async () => ({ status: 'failed' }), monoPaymentReference: (p: string) => `${p}REF${Math.random().toString(36).slice(2, 8)}`, MONO_MIN_DEBIT: 200 }));
vi.mock('@/lib/mandate-service', () => ({ refreshMandate: async () => null }));
vi.mock('@/lib/queue', () => ({ enqueueNotification: async () => 'job' }));
vi.mock('@/lib/paystack-balance', () => ({ alertFinance: async () => null }));
vi.mock('@/lib/loan-settings', () => ({ getLoanTerms: async () => ({ collectionRetries: 3 }) }));

import { collectRepaymentById } from '@/lib/collection-service';
import { debitOutcome, mandateEventFields, paystackMandateStatus, PaystackDebitError } from '@/lib/paystack-direct-debit';

const user = { id: 'u1', email: 'rider@x', paystackAuthCode: 'AUTH_card', wallet: { mainBalance: 100 } };
const repayment = () => ({
  id: 'r1', installmentNumber: 3, amount: 3812, lateFee: 0, amountPaid: 0, retryCount: 0, status: 'upcoming', userId: 'u1', loanId: 'l1',
  loanRelation: { user, savingsPerDay: 0, repaymentIntervalDays: 7, repaymentDayOfWeek: null },
});
const mandate = (id: string, code: string) => ({ id, provider: 'paystack', authorizationCode: code, monoMandateId: null, status: 'ready', readyToDebit: true });

beforeEach(() => {
  h.charges = []; h.chargeAnswers = []; h.verifyAnswer = null; h.settled = []; h.txns = []; h.inFlight = null; h.failedToday = []; h.cardCharged = 0;
  h.mandates = [mandate('m1', 'AUTH_gtb'), mandate('m2', 'AUTH_opay')];
});

describe('Paystack mandate status', () => {
  it('maps Paystack states and events to ours', () => {
    expect(paystackMandateStatus({ mandateStatus: 'active' })).toBe('ready');
    expect(paystackMandateStatus({ mandateStatus: 'pending' })).toBe('approved');
    expect(paystackMandateStatus({ mandateStatus: 'revoked' })).toBe('cancelled');
    expect(paystackMandateStatus({ event: 'direct_debit.authorization.created' })).toBe('approved');
    expect(paystackMandateStatus({ event: 'direct_debit.authorization.active' })).toBe('ready');
    expect(paystackMandateStatus({ active: false, hasAuthorization: true })).toBe('approved');
    expect(paystackMandateStatus({})).toBeNull();
  });
  it('marks a set-up Verify Authorization says failed, but not one with a mandate', () => {
    expect(paystackMandateStatus({ setupStatus: 'failed' })).toBe('failed');
    expect(paystackMandateStatus({ setupStatus: 'pending' })).toBeNull();
    expect(paystackMandateStatus({ setupStatus: 'failed', hasAuthorization: true })).toBe('approved');
  });
  it('reads mandate webhooks with the details nested in authorization, or flat', () => {
    expect(mandateEventFields({
      authorization: { authorization_code: 'AUTH_1', bank: 'GTBank', last4: '6789', active: true },
      customer: { customer_code: 'CUS_1', email: 'r@x' },
    })).toEqual({ reference: null, authorizationCode: 'AUTH_1', bank: 'GTBank', last4: '6789', active: true, customerCode: 'CUS_1', email: 'r@x' });
    expect(mandateEventFields({ reference: 'ref1', authorization_code: 'AUTH_2', account_number: '0123456789', active: false }))
      .toMatchObject({ reference: 'ref1', authorizationCode: 'AUTH_2', last4: '6789', active: false });
  });
  it('reads a charge result', () => {
    expect(debitOutcome('processing')).toBe('pending');
    expect(debitOutcome('success')).toBe('success');
    expect(debitOutcome('failed')).toBe('failed');
    expect(debitOutcome('abandoned')).toBe('failed');
    expect(debitOutcome('pending')).toBe('pending');
    expect(debitOutcome('ongoing')).toBe('pending');
    expect(debitOutcome(undefined)).toBe('pending');
  });
});

describe('collecting from several bank accounts', () => {
  it('takes the payment from the second account when the first is short, and leaves the card alone', async () => {
    h.chargeAnswers = [{ status: 'failed', gateway_response: 'Insufficient funds' }, { status: 'success', amount: 381200 }];
    const r = await collectRepaymentById(repayment(), { notify: false });
    expect(r).toEqual({ success: true, method: 'direct_debit' });
    expect(h.charges.map((c) => c.authorizationCode)).toEqual(['AUTH_gtb', 'AUTH_opay']);
    expect(h.txns[0].status).toBe('failed');
    // The ₦50 service charge goes on top of the ₦3,812 due, and is recorded for settlement.
    expect(h.charges.map((c) => c.amountNaira)).toEqual([3862, 3862]);
    expect(h.txns[1]).toMatchObject({ amount: 3862, metadata: { serviceCharge: 50 } });
    expect(h.settled).toHaveLength(1);
    expect(h.cardCharged).toBe(0);
  });

  it('waits when a debit is processing, without trying another account', async () => {
    h.chargeAnswers = [{ status: 'pending' }];
    const r = await collectRepaymentById(repayment(), { notify: false });
    expect(r).toEqual({ success: false, status: 'processing' });
    expect(h.charges).toHaveLength(1);
    expect(h.cardCharged).toBe(0);
  });

  it('treats no answer from Paystack as processing (the debit may still go through)', async () => {
    h.chargeAnswers = [new PaystackDebitError('Paystack could not be reached: timeout', 502)];
    const r = await collectRepaymentById(repayment(), { notify: false });
    expect(r).toEqual({ success: false, status: 'processing' });
    expect(h.charges).toHaveLength(1);
    expect(h.txns[0].status).toBe('pending');
  });

  it('skips an account whose debit already failed for this payment today', async () => {
    h.failedToday = [{ metadata: { mandateId: 'm1' } }];
    h.chargeAnswers = [{ status: 'success' }];
    const r = await collectRepaymentById(repayment(), { notify: false });
    expect(r.success).toBe(true);
    expect(h.charges.map((c) => c.authorizationCode)).toEqual(['AUTH_opay']);
  });

  it('falls back to the card when every account fails', async () => {
    h.chargeAnswers = [{ status: 'failed' }, { status: 'failed' }];
    const r = await collectRepaymentById(repayment(), { notify: false });
    expect(r.success).toBe(false);
    expect(h.charges).toHaveLength(2);
    expect(h.cardCharged).toBe(1);
    expect((r as any).bankDebit).toBe(true);
  });

  it('settles a debit from an earlier run that went through, without charging again', async () => {
    h.inFlight = { id: 'old', provider: 'paystack', providerRef: 'DDPOLD', createdAt: new Date(Date.now() - 3 * 3600_000), metadata: {} };
    h.verifyAnswer = { status: 'success', amount: 381200 };
    const r = await collectRepaymentById(repayment(), { notify: false });
    expect(r).toEqual({ success: true, method: 'direct_debit' });
    expect(h.settled[0]).toMatchObject({ reference: 'DDPOLD', status: 'success', amount: 381200 });
    expect(h.charges).toHaveLength(0);
  });

  it('tries again when the earlier debit never reached Paystack', async () => {
    h.inFlight = { id: 'old', provider: 'paystack', providerRef: 'DDPOLD', createdAt: new Date(Date.now() - 3 * 3600_000), metadata: {} };
    h.verifyAnswer = new PaystackDebitError('Transaction reference not found', 400);
    h.chargeAnswers = [{ status: 'success' }];
    const r = await collectRepaymentById(repayment(), { notify: false });
    expect(r.success).toBe(true);
    expect((h.inFlight as any).status).toBe('failed');
    expect(h.charges).toHaveLength(1);
  });

  it('does not ask Paystack about a debit started minutes ago', async () => {
    h.inFlight = { id: 'new', provider: 'paystack', providerRef: 'DDPNEW', createdAt: new Date(Date.now() - 5 * 60_000), metadata: {} };
    h.verifyAnswer = new Error('should not be called');
    const r = await collectRepaymentById(repayment(), { notify: false });
    expect(r).toEqual({ success: false, status: 'processing' });
    expect(h.charges).toHaveLength(0);
  });
});
