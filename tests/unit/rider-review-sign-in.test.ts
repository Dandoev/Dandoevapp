// The store reviewers' fixed sign-in code: one test bike, only while both settings are saved. No database.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const s = vi.hoisted(() => ({ settings: {} as Record<string, string | undefined>, otps: [] as Record<string, unknown>[] }));
const sendSms = vi.hoisted(() => vi.fn(async () => {}));
vi.mock('@/lib/integration-settings', () => ({ getSetting: async (k: string) => s.settings[k] }));
vi.mock('@/lib/termii', () => ({ sendSms }));
vi.mock('@/lib/ops/common', async (original) => ({
  ...(await original<typeof import('@/lib/ops/common')>()),
  currentRiderOf: async (id: string) => ({ userId: `rider-of-${id}` }),
}));
vi.mock('@/lib/prisma', () => ({
  default: {
    bikeUnit: { findUnique: async ({ where }: { where: { chassisNumber: string } }) => ({ id: where.chassisNumber, status: 'allocated' }) },
    user: { findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, phone: '+2348030000001' }) },
    opsRiderOtp: {
      create: async ({ data }: { data: Record<string, unknown> }) => { const o = { id: `otp${s.otps.length}`, attempts: 0, usedAt: null, ...data }; s.otps.push(o); return o; },
      findUnique: async ({ where }: { where: { id: string } }) => s.otps.find((o) => o.id === where.id) ?? null,
      update: async () => ({}),
    },
    opsRiderSession: { updateMany: async () => ({}), create: async () => ({}) },
    auditLog: { create: async () => ({}) },
    $transaction: async (all: unknown[]) => Promise.all(all),
  },
}));

import { startRiderSignIn, verifyRiderSignIn } from '@/lib/ops/rider-auth';

describe('Store reviewer sign-in', () => {
  beforeEach(() => {
    s.otps = [];
    s.settings = { RIDER_REVIEW_CHASSIS: 'test-0001', RIDER_REVIEW_CODE: '481920' };
    sendSms.mockClear();
  });

  it('opens the test bike with the fixed code and texts nobody', async () => {
    const { requestId } = await startRiderSignIn('TEST 0001');
    expect(sendSms).not.toHaveBeenCalled();
    await expect(verifyRiderSignIn(requestId, '481921')).rejects.toMatchObject({ code: 'wrong_code' });
    expect(await verifyRiderSignIn(requestId, '481920')).toMatchObject({ userId: 'rider-of-TEST0001' });
  });

  it('never opens another bike', async () => {
    const { requestId } = await startRiderSignIn('REAL0002');
    expect(sendSms).toHaveBeenCalledOnce();
    const sent = String((sendSms.mock.calls as unknown as string[][])[0][1]).match(/\d{6}/)![0];
    if (sent !== '481920') await expect(verifyRiderSignIn(requestId, '481920')).rejects.toMatchObject({ code: 'wrong_code' });
    expect(await verifyRiderSignIn(requestId, sent)).toMatchObject({ userId: 'rider-of-REAL0002' });
  });

  it.each([
    ['no code', { RIDER_REVIEW_CODE: undefined }],
    ['no bike', { RIDER_REVIEW_CHASSIS: undefined }],
    ['a code that is not 6 digits', { RIDER_REVIEW_CODE: '1234' }],
  ])('is off with %s: the test bike gets an SMS like any other', async (_, change) => {
    Object.assign(s.settings, change);
    await startRiderSignIn('TEST0001');
    expect(sendSms).toHaveBeenCalledOnce();
  });
});
