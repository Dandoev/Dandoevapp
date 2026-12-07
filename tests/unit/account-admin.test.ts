import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = {
  user: null as Record<string, unknown> | null,
  loans: [] as { id: string; status: string; bike: { name: string } | null; _count?: { repayments: number } }[],
  bank: null as { bankName: string; accountNumber: string; accountName: string | null } | null,
  owed: { amount: 0, amountPaid: 0, lateFee: 0 },
  recovery: 0,
};

vi.mock('@/lib/prisma', () => ({
  default: {
    user: { findUnique: async () => db.user },
    loan: { findMany: async () => db.loans },
    repayment: { aggregate: async () => ({ _sum: db.owed }) },
    recoveryCase: { count: async () => db.recovery },
    riderVerification: { count: async () => 1 },
    kycDocument: { count: async () => 2 },
    smileIdJob: { count: async () => 1 },
    bvnVerification: { count: async () => 0 },
    addressVerification: { count: async () => 0 },
    guarantor: { count: async () => 2 },
  },
}));
vi.mock('@/lib/termii', () => ({ sendSms: async () => ({}) }));
vi.mock('@/lib/resend', () => ({ sendEmail: async () => ({}) }));
vi.mock('@/lib/storage', () => ({ deletePrivateFiles: async () => {}, deleteStoredFiles: async () => 0 }));
vi.mock('@/lib/account-deletion', () => ({ performAccountDeletion: async () => {} }));
vi.mock('@/lib/inventory', () => ({ broadcastStockUpdates: async () => {}, releaseBikeStock: async () => null }));
vi.mock('@/lib/user-profile', () => ({ forgetUserProfile: () => {} }));
vi.mock('@/lib/account-closure-money', () => ({ refundBank: async () => db.bank, payDebtFromWallet: async () => 0, refundWallet: async () => null }));
vi.mock('@/lib/payouts', () => ({ PayoutError: class extends Error {} }));
vi.mock('@/lib/logger', () => ({ default: { info: () => {}, warn: () => {}, error: () => {} } }));

import { previewAccountAction } from '@/lib/account-admin';

const customer = (over: Record<string, unknown> = {}) => ({
  id: 'u1', firstName: 'Ada', lastName: 'Obi', role: 'customer', customerStatus: 'registered',
  email: '2348031234567@phone.dandoev.app', phone: '+2348031234567', wallet: { mainBalance: 0, lockedSaving: 0 }, ...over,
});

beforeEach(() => {
  db.user = customer();
  db.loans = [];
  db.owed = { amount: 0, amountPaid: 0, lateFee: 0 };
  db.recovery = 0;
  db.bank = { bankName: 'GTBank', accountNumber: '0123456789', accountName: 'ADA OBI' };
});

describe('staff reset KYC / delete account', () => {
  it('a phone sign-up is told by SMS; an email sign-up by email', async () => {
    expect((await previewAccountAction('u1', 'delete'))!.user).toMatchObject({ registeredWith: 'phone', notifyVia: 'sms', contact: '•••4567' });
    db.user = customer({ email: 'ada@example.com' });
    expect((await previewAccountAction('u1', 'delete'))!.user).toMatchObject({ registeredWith: 'email', notifyVia: 'email' });
  });

  it('applications still being decided do not block: they are listed to be cancelled', async () => {
    db.loans = [{ id: 'l1', status: 'under_review', bike: { name: 'X2' } }];
    const p = (await previewAccountAction('u1', 'delete'))!;
    expect(p.blockers).toEqual([]);
    expect(p.cancelApplications).toEqual([{ id: 'l1', status: 'under_review', bike: 'X2' }]);
  });

  it('a running plan or money owed blocks resetting KYC', async () => {
    db.loans = [{ id: 'l1', status: 'active', bike: { name: 'X2' }, _count: { repayments: 12 } }];
    db.owed = { amount: 50_000, amountPaid: 10_000, lateFee: 0 };
    const p = (await previewAccountAction('u1', 'reset_kyc'))!;
    expect(p.blockers.join(' ')).toMatch(/plan/);
    expect(p.blockers.join(' ')).toMatch(/owe ₦40,000/);
  });

  it('deleting: debt the wallet cannot cover blocks it', async () => {
    db.loans = [{ id: 'l1', status: 'active', bike: { name: 'X2' }, _count: { repayments: 12 } }];
    db.owed = { amount: 50_000, amountPaid: 10_000, lateFee: 0 };
    db.user = customer({ wallet: { mainBalance: 15_000, lockedSaving: 0 } });
    expect((await previewAccountAction('u1', 'delete', 'super_admin'))!.blockers.join(' ')).toMatch(/owe ₦40,000 .* only ₦15,000: ₦25,000/);
  });

  it('deleting: the wallet pays the debt first and the rest is refunded (super admin)', async () => {
    db.loans = [{ id: 'l1', status: 'active', bike: { name: 'X2' }, _count: { repayments: 12 } }];
    db.owed = { amount: 50_000, amountPaid: 10_000, lateFee: 0 };
    db.user = customer({ wallet: { mainBalance: 45_000, lockedSaving: 5_000 } });
    const p = (await previewAccountAction('u1', 'delete', 'super_admin'))!;
    expect(p.blockers).toEqual([]);
    expect(p.money).toEqual({ owed: 40_000, walletPays: 40_000, refund: 10_000, refundTo: 'GTBank ••6789 (ADA OBI)' });
    expect((await previewAccountAction('u1', 'delete', 'operations_admin'))!.blockers.join(' ')).toMatch(/only a super admin/);
  });

  it('deleting: a refund needs a saved bank account; a plan not started still blocks', async () => {
    db.user = customer({ wallet: { mainBalance: 5000, lockedSaving: 0 } });
    db.bank = null;
    expect((await previewAccountAction('u1', 'delete', 'super_admin'))!.blockers.join(' ')).toMatch(/no bank account is saved/);
    expect((await previewAccountAction('u1', 'reset_kyc'))!.blockers).toEqual([]);
    db.user = customer();
    db.loans = [{ id: 'l1', status: 'approved', bike: { name: 'X2' }, _count: { repayments: 0 } }];
    expect((await previewAccountAction('u1', 'delete', 'super_admin'))!.blockers.join(' ')).toMatch(/not started/);
  });

  it('staff accounts are not deleted from here', async () => {
    db.user = customer({ role: 'finance_admin' });
    expect((await previewAccountAction('u1', 'delete'))!.blockers.join(' ')).toMatch(/staff account/);
  });
});
