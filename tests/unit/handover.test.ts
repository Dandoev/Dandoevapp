// Bike handover codes: corrected numbers show on the next scan, and codes renew themselves. No database.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ config: new Map<string, string>(), loan: {} as Record<string, any> }));
vi.mock('@/lib/prisma', () => {
  const systemConfig = {
    findUnique: async ({ where }: any) => (db.config.has(where.key) ? { key: where.key, value: db.config.get(where.key) } : null),
    upsert: async ({ where, create }: any) => { db.config.set(where.key, create.value); },
    updateMany: async ({ where, data }: any) => {
      if (!db.config.has(where.key) || (where.value !== undefined && db.config.get(where.key) !== where.value)) return { count: 0 };
      if (data.value !== undefined) db.config.set(where.key, data.value);
      return { count: 1 };
    },
    deleteMany: async ({ where }: any) => ({ count: db.config.delete(where.key) ? 1 : 0 }),
  };
  const client: any = {
    systemConfig,
    loan: {
      findUnique: async () => ({ ...db.loan }),
      findMany: async () => [{ id: db.loan.id }],
      updateMany: async ({ data }: any) => { Object.assign(db.loan, data); return { count: 1 }; },
    },
    user: { findUnique: async () => ({ firstName: 'Ada', lastName: 'Staff', email: null }) },
    auditLog: { create: async () => ({}) },
    notification: { create: async () => ({}) },
    bikeUnit: { updateMany: async () => ({ count: 0 }) },
    invoice: { findUnique: async () => null },
  };
  // Like the real one: a failed transaction leaves nothing changed.
  client.$transaction = async (fn: any) => {
    const before = new Map(db.config);
    try { return await fn(client); } catch (e) { db.config = before; throw e; }
  };
  return { default: client };
});
vi.mock('@/lib/field-encryption', () => ({ encryptField: (s: string) => `enc:${s}`, decryptField: (s: string) => s.slice(4) }));
vi.mock('@/lib/plan-start', () => ({ PLAN_START_TX: {}, startRepayments: async () => ({}), notifyPlanStarted: async () => {} }));
vi.mock('@/lib/direct-debit', () => ({ assertDirectDebitForHandover: async () => {}, DirectDebitError: class extends Error {} }));
vi.mock('@/lib/receipts', () => ({ issueHandoverReceipt: async () => {} }));

import { checkHandover, confirmHandover, createHandoverCode, handoverStatus, keepCodeForPrint, RENEW_MINUTES, updateBikeNumbers } from '@/lib/handover';

const later = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000);
const numbers = { chassisNumber: 'NEW-1', batteryNumber1: 'B2', chargerNumber: 'C2' };

describe('bike handover codes', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    db.config = new Map();
    db.loan = {
      id: 'loan-1', userId: 'u1', status: 'approved', disbursedAt: null, chassisNumber: 'OLD-1', bikeSerialNumber: null,
      batteryNumber1: 'B1', batteryNumber2: null, chargerNumber: 'C1', imeiNumber: null,
      bike: { name: 'X2', brand: 'DandoEv', images: [] }, user: { firstName: 'Rider', lastName: 'One', phone: null },
    };
  });
  afterEach(() => { vi.useRealTimers(); });

  it('shows corrected numbers when the same QR is scanned again', async () => {
    const { qr } = await createHandoverCode('loan-1', 's1');
    expect((await checkHandover('u1', { qr })).chassisNumber).toBe('OLD-1');
    await updateBikeNumbers('loan-1', 's1', numbers);
    expect((await checkHandover('u1', { qr })).chassisNumber).toBe('NEW-1');
    expect((await confirmHandover('u1', { qr })).chassisNumber).toBe('NEW-1');
  });

  it('never confirms numbers the rider has not seen, and the code still works after', async () => {
    const { qr } = await createHandoverCode('loan-1', 's1');
    await checkHandover('u1', { qr });
    await updateBikeNumbers('loan-1', 's1', numbers);
    await expect(confirmHandover('u1', { qr })).rejects.toThrow('numbers were updated');
    await checkHandover('u1', { qr });
    await confirmHandover('u1', { qr });
    await expect(confirmHandover('u1', { qr })).rejects.toThrow('no longer open');
  });

  it('renews the code when due; the replaced one works a little longer, then stops', async () => {
    const first = await createHandoverCode('loan-1', 's1');
    later(RENEW_MINUTES - 1);
    expect((await handoverStatus('loan-1')).open).toMatchObject({ qr: first.qr, renews: true });
    later(1);
    const second = (await handoverStatus('loan-1')).open as { qr: string };
    expect(second.qr).not.toBe(first.qr);
    await checkHandover('u1', { qr: first.qr });
    later(RENEW_MINUTES);
    // Scanning the old QR many times must not lock the new one.
    for (let i = 0; i < 6; i++) await expect(checkHandover('u1', { qr: first.qr })).rejects.toThrow('replaced by a new one');
    await checkHandover('u1', { qr: second.qr });
  });

  it('keeps a printed code as it is', async () => {
    const { qr } = await createHandoverCode('loan-1', 's1');
    expect((await keepCodeForPrint('loan-1')).qr).toBe(qr);
    later(60);
    expect((await handoverStatus('loan-1')).open).toMatchObject({ qr, renews: false });
    await checkHandover('u1', { qr });
  });

  it('still locks after 5 wrong typed codes, and refuses another customer', async () => {
    const { qr, code } = await createHandoverCode('loan-1', 's1');
    await expect(checkHandover('u2', { qr })).rejects.toThrow('another customer');
    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) await expect(checkHandover('u1', { code: wrong })).rejects.toThrow('isn’t right');
    await expect(checkHandover('u1', { code })).rejects.toThrow('Too many wrong tries');
  });
});
