// Locked out of the Rider app for missed payments: when, and what stays open. No database.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ missed: [] as number[], userId: 'u1' }));
vi.mock('@/lib/prisma', () => ({
  default: { repayment: { groupBy: vi.fn(async () => db.missed.map((n, i) => ({ loanId: `l${i}`, _count: { _all: n } }))) } },
}));
vi.mock('@/lib/ops/rider-auth', () => ({
  RiderAuthError: class extends Error {},
  riderFromToken: async () => ({ userId: 'u1', bikeUnitId: 'b1', sessionId: 's1' }),
  signOutRider: async () => {},
}));
vi.mock('@/lib/ops/rider-views', () => ({ riderBike: async () => ({ model: 'X2' }) }));
vi.mock('@/lib/ops/emergency', () => ({ riderEmergency: async () => ({ open: null }) }));
vi.mock('@/lib/ops/rider-wallet', () => ({ riderWallet: async () => null }));

import { NextRequest } from 'next/server';
import { DELETE, GET, POST } from '@/app/api/rider/[...path]/route';
import { riderPaymentLock } from '@/lib/ops/rider-lock';

const call = (fn: typeof GET, method: string, path: string) =>
  fn(new NextRequest(`http://x/api/rider/${path}`, { method, ...(method === 'POST' ? { body: '{}' } : {}) }), { params: Promise.resolve({ path: path.split('/') }) });

describe('Rider app lock for missed payments', () => {
  beforeEach(() => { db.missed = []; });

  it('locks on the 4th missed payment of one plan, not before', async () => {
    expect(await riderPaymentLock('u1')).toBeNull();
    db.missed = [3];
    expect(await riderPaymentLock('u1')).toBeNull();
    db.missed = [2, 2];
    expect(await riderPaymentLock('u1')).toBeNull();
    db.missed = [4];
    expect(await riderPaymentLock('u1')).toContain('missed 4 payments');
  });

  it('refuses everything but sign-out and emergency while locked', async () => {
    db.missed = [4];
    for (const [fn, method, path] of [[GET, 'GET', 'bike'], [GET, 'GET', 'wallet'], [POST, 'POST', 'wallet/withdraw'], [POST, 'POST', 'commands'], [POST, 'POST', 'swaps'], [POST, 'POST', 'faults/f1/files'], [DELETE, 'DELETE', 'service/book']] as const) {
      const res = await call(fn, method, path);
      expect([path, res.status, (await res.json()).code]).toEqual([path, 403, 'payments_locked']);
    }
    expect((await call(GET, 'GET', 'emergency')).status).toBe(200);
    expect((await call(POST, 'POST', 'auth/sign-out')).status).toBe(200);
  });

  it('opens again once enough is paid', async () => {
    db.missed = [3];
    expect((await call(GET, 'GET', 'bike')).status).toBe(200);
  });
});
