import { describe, it, expect, vi, beforeEach } from 'vitest';

// "Continue setup" after Paystack's page failed: a new link, not the same one again.
const h = vi.hoisted(() => ({ rows: [] as Record<string, any>[], refreshed: 'initiated', links: 0, loanStatus: 'active' }));

vi.mock('@/lib/prisma', () => ({
  default: {
    debitMandate: {
      findMany: async () => [...h.rows],
      create: async ({ data }: any) => { const r = { id: `m${h.rows.length + 1}`, status: 'initiated', readyToDebit: false, createdAt: new Date(), ...data }; h.rows.unshift(r); return r; },
      updateMany: async ({ where, data }: any) => { h.rows.filter((r) => where.id.in.includes(r.id)).forEach((r) => Object.assign(r, data)); return {}; },
    },
    loan: { findFirst: async ({ where }: any) => (where.status.in.includes(h.loanStatus) ? { id: 'l1', loanAmount: 1000, totalRepayable: 1000, tenure: 12, repayments: [] } : null) },
    user: { findUnique: async () => ({ id: 'u1', email: 'r@x.co' }) },
    repayment: { aggregate: async () => ({ _sum: { amountPaid: 0 } }) },
    auditLog: { create: async () => ({}) },
  },
}));
vi.mock('@/lib/integration-settings', () => ({ getSetting: async (k: string) => (k === 'PAYSTACK_SECRET_KEY' ? 'key' : null) }));
vi.mock('@/lib/paystack-direct-debit', () => ({
  PaystackDebitError: class extends Error {},
  initializeAuthorization: async () => { h.links++; return { redirect_url: `https://link/new${h.links}`, reference: `new${h.links}`, access_code: 'x' }; },
}));
vi.mock('@/lib/mandate-service', () => ({
  mandateView: (r: any) => ({ id: r.id, status: r.status, url: r.status === 'initiated' ? r.monoUrl : null }),
  refreshMandate: async (r: any) => Object.assign(r, { status: h.refreshed }),
}));
vi.mock('@/lib/mono-direct-debit', () => ({ initiateMandate: async () => ({}), monoPaymentReference: () => 'ref' }));
vi.mock('@/lib/mono', () => ({ getMonoSecretKey: async () => null }));
vi.mock('@/lib/field-encryption', () => ({ decryptField: (v: string) => v }));
vi.mock('@/lib/queue', () => ({ enqueueNotification: async () => 'job' }));
vi.mock('@/lib/logger', () => ({ default: { info: () => {}, warn: () => {}, error: () => {} } }));

import { startDirectDebit } from '@/lib/direct-debit';

const old = (minutes: number, over = {}) => ({
  id: 'old', userId: 'u1', provider: 'paystack', status: 'initiated', monoUrl: 'https://link/old', readyToDebit: false,
  createdAt: new Date(Date.now() - minutes * 60_000), endDate: new Date(Date.now() + 86_400_000), ...over,
});
beforeEach(() => { h.rows = []; h.refreshed = 'initiated'; h.links = 0; h.loanStatus = 'active'; });

describe('starting a direct debit again', () => {
  it('replaces an unfinished Paystack link and stops offering the old one, but keeps its row open', async () => {
    h.rows = [old(20)];
    expect((await startDirectDebit('u1')).url).toBe('https://link/new1');
    expect(h.rows.find((r) => r.id === 'old')).toMatchObject({ monoUrl: null, status: 'initiated' });
  });
  it('a double tap opens the same link', async () => {
    h.rows = [old(1)];
    expect((await startDirectDebit('u1')).url).toBe('https://link/old');
    expect(h.links).toBe(0);
  });
  it('makes no new link when the earlier attempt was approved after all', async () => {
    h.rows = [old(20)]; h.refreshed = 'approved';
    await expect(startDirectDebit('u1')).rejects.toMatchObject({ status: 409 });
    expect(h.links).toBe(0);
  });
  it('a Mono link is still reused', async () => {
    h.rows = [old(20, { provider: 'mono' })];
    expect((await startDirectDebit('u1')).url).toBe('https://link/old');
  });
});

describe('which plans can have a direct debit', () => {
  it('a plan in default can: it is still collected, and the weekly reminder sends the link', async () => {
    h.loanStatus = 'defaulted';
    expect((await startDirectDebit('u1')).url).toBe('https://link/new1');
  });
  it('a finished plan cannot', async () => {
    h.loanStatus = 'completed';
    await expect(startDirectDebit('u1')).rejects.toMatchObject({ status: 412 });
  });
});
