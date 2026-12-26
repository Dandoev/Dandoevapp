/* eslint-disable @typescript-eslint/no-explicit-any -- loose stand-ins for the database */
import { describe, it, expect, vi, beforeEach } from 'vitest';

// The bank a rider chooses decides who sets the direct debit up: OPay and Kuda → Mono (when switched on), the rest → Paystack.
const h = vi.hoisted(() => ({
  rows: [] as Record<string, any>[], settings: {} as Record<string, string>, monoKey: 'mk' as string | null,
  paystack: 0, mono: 0, paystackRefuses: false, banks: ['Access Bank', 'Zenith Bank'],
}));

vi.mock('@/lib/prisma', () => ({
  default: {
    debitMandate: {
      findMany: async () => [...h.rows],
      create: async ({ data }: any) => { const r = { id: `m${h.rows.length + 1}`, provider: 'mono', status: 'initiated', readyToDebit: false, bankName: null, createdAt: new Date(), ...data }; h.rows.unshift(r); return r; },
      update: async ({ where, data }: any) => Object.assign(h.rows.find((r) => r.id === where.id)!, data),
      updateMany: async ({ where, data }: any) => { h.rows.filter((r) => where.id.in.includes(r.id)).forEach((r) => Object.assign(r, data)); return {}; },
    },
    loan: { findFirst: async () => ({ id: 'l1', loanAmount: 1000, totalRepayable: 1000, tenure: 12, repayments: [] }) },
    user: { findUnique: async () => ({ id: 'u1', email: 'r@x.co', firstName: 'A', lastName: 'B' }) },
    repayment: { aggregate: async () => ({ _sum: { amountPaid: 0 } }) },
    auditLog: { create: async () => ({}) },
  },
}));
vi.mock('@/lib/integration-settings', () => ({ getSetting: async (k: string) => h.settings[k] }));
vi.mock('@/lib/paystack-direct-debit', () => {
  class PaystackDebitError extends Error { constructor(m: string, public status = 502) { super(m); } }
  return {
    PaystackDebitError,
    directDebitBanks: async () => h.banks,
    initializeAuthorization: async () => {
      if (h.paystackRefuses) throw new PaystackDebitError('Not enabled', 400);
      h.paystack++; return { redirect_url: `https://paystack/${h.paystack}`, reference: `p${h.paystack}`, access_code: 'x' };
    },
  };
});
vi.mock('@/lib/mandate-service', () => ({
  mandateView: (r: any) => ({ id: r.id, status: r.status, url: r.status === 'initiated' ? r.monoUrl : null }),
  refreshMandate: async (r: any) => r,
}));
vi.mock('@/lib/mono-direct-debit', () => ({
  initiateMandate: async () => { h.mono++; return { monoUrl: `https://mono/${h.mono}`, mandateId: `mm${h.mono}`, mandateType: 'emandate' }; },
  monoPaymentReference: () => 'ref',
}));
vi.mock('@/lib/mono', () => ({ getMonoSecretKey: async () => h.monoKey }));
vi.mock('@/lib/field-encryption', () => ({ decryptField: (v: string) => v }));
vi.mock('@/lib/queue', () => ({ enqueueNotification: async () => 'job' }));
vi.mock('@/lib/logger', () => ({ default: { info: () => {}, warn: () => {}, error: () => {} } }));

import { debitBankOptions, startDirectDebit } from '@/lib/direct-debit';

const ids = async () => (await debitBankOptions())?.map((b) => b.id);
beforeEach(() => {
  Object.assign(h, { rows: [], settings: { PAYSTACK_SECRET_KEY: 'k', DIRECT_DEBIT_OPAY_KUDA: 'on' }, monoKey: 'mk', paystack: 0, mono: 0, paystackRefuses: false, banks: ['Access Bank', 'Zenith Bank'] });
});

describe('the banks a rider can choose', () => {
  it('leaves OPay and Kuda out until the switch is on', async () => {
    delete h.settings.DIRECT_DEBIT_OPAY_KUDA;
    expect(await ids()).toEqual(['Access Bank', 'Zenith Bank']);
    await expect(startDirectDebit('u1', { bank: 'opay' })).rejects.toMatchObject({ status: 400 });
    expect(h.mono + h.paystack).toBe(0);
  });
  it('offers them when it is on, but not without a Mono key', async () => {
    expect(await ids()).toEqual(['opay', 'kuda', 'Access Bank', 'Zenith Bank']);
    h.monoKey = null;
    expect(await ids()).toEqual(['Access Bank', 'Zenith Bank']);
  });
  it('lists a bank once if Paystack starts supporting it', async () => {
    h.banks = ['Access Bank', 'OPay Digital Services Limited (OPay)'];
    expect(await ids()).toEqual(['kuda', ...h.banks]);
  });
  it('asks nothing when all new ones go to Mono', async () => {
    h.settings.DIRECT_DEBIT_PROVIDER = 'mono';
    expect(await debitBankOptions()).toBeNull();
    expect((await startDirectDebit('u1', { bank: 'Access Bank' })).url).toBe('https://mono/1');
  });
});

describe('who sets it up', () => {
  it('OPay goes to Mono, another bank to Paystack, and no bank (older apps) to Paystack', async () => {
    expect((await startDirectDebit('u1', { bank: 'opay' })).url).toBe('https://mono/1');
    h.rows = [];
    expect((await startDirectDebit('u1', { bank: 'Access Bank' })).url).toBe('https://paystack/1');
    h.rows = [];
    expect((await startDirectDebit('u1')).url).toBe('https://paystack/2');
  });
  it('switching to OPay straight after starting on Paystack opens Mono and retires the old link', async () => {
    await startDirectDebit('u1', { bank: 'Access Bank' });
    expect((await startDirectDebit('u1', { bank: 'opay' })).url).toBe('https://mono/1');
    expect(h.rows.find((r) => r.provider === 'paystack')).toMatchObject({ monoUrl: null, status: 'initiated' });
  });
  it('switching from OPay to a Paystack bank opens Paystack and retires the Mono link', async () => {
    await startDirectDebit('u1', { bank: 'opay' });
    expect((await startDirectDebit('u1', { bank: 'Zenith Bank' })).url).toBe('https://paystack/1');
    expect(h.rows.find((r) => r.provider === 'mono')).toMatchObject({ monoUrl: null });
  });
  it('choosing OPay again reuses its Mono link', async () => {
    await startDirectDebit('u1', { bank: 'opay' });
    expect((await startDirectDebit('u1', { bank: 'opay' })).url).toBe('https://mono/1');
    expect(h.mono).toBe(1);
  });
  it('a Mono link made because Paystack refused is reused, not made again on every tap', async () => {
    h.paystackRefuses = true;
    await startDirectDebit('u1', { bank: 'Access Bank' });
    expect((await startDirectDebit('u1', { bank: 'Access Bank' })).url).toBe('https://mono/1');
    expect(h.mono).toBe(1);
  });
});
