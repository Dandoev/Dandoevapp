import { describe, it, expect, vi, beforeEach } from 'vitest';

// A tiny wallet + payment store, enough for payoutFromWallet.
const { state, tx } = vi.hoisted(() => {
const state = { balance: 0, customerStatus: 'registered', txns: [] as any[] };
const tx = {
  user: { findUnique: async () => ({ customerStatus: state.customerStatus }) },
  wallet: {
    updateMany: async ({ where, data }: any) => {
      if (state.balance < where.mainBalance.gte) return { count: 0 };
      state.balance -= data.mainBalance.decrement; return { count: 1 };
    },
    update: async ({ data }: any) => { state.balance += data.mainBalance.increment; },
  },
  paymentTransaction: {
    create: async ({ data }: any) => { const t = { id: `t${state.txns.length}`, ...data }; state.txns.push(t); return t; },
    update: async ({ where, data }: any) => Object.assign(state.txns.find((t: any) => t.id === where.id), data),
  },
};
return { state, tx };
});
vi.mock('@/lib/prisma', () => ({ default: { $transaction: async (fn: any) => fn(tx), ...tx } }));
vi.mock('@/lib/wallet', () => ({ ensureWallet: async () => ({ id: 'w1', mainBalance: state.balance }) }));
vi.mock('@/lib/ledger', () => ({ postLedgerEntries: async () => undefined }));
vi.mock('@/lib/queue', () => ({ enqueueNotification: async () => undefined }));
vi.mock('@/lib/integration-settings', () => ({ getSetting: async () => 'sk_test_x' }));

import { bankCodeForName, nameMatches, payoutFromWallet, PayoutError } from '@/lib/payouts';

const reply = (data: unknown, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => ({ status: ok, message: ok ? 'ok' : 'Insufficient balance', data }) });
const bank = { code: '058', name: 'GTBank', accountNumber: '0123456789', accountName: 'ADA OBI' };

beforeEach(() => { state.balance = 5000; state.customerStatus = 'registered'; state.txns = []; vi.restoreAllMocks(); });

describe('payouts', () => {
  it('only pays an account in the customer\'s own name', () => {
    expect(nameMatches('OBI ADA CHIOMA', 'Ada', 'Obi')).toBe(true);
    expect(nameMatches('EMEKA JOHN', 'Ada', 'Obi')).toBe(false);
    expect(nameMatches('ADA MUSA', 'Ada', 'Obi')).toBe(false);
  });

  it('finds the Paystack bank code from a saved bank name', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(reply([{ name: 'Guaranty Trust Bank', code: '058' }, { name: 'Access Bank', code: '044' }]) as any);
    expect(await bankCodeForName('Guaranty Trust Bank Plc')).toBe('058');
    expect(await bankCodeForName('Access Bank')).toBe('044');
  });

  it('takes the money off the wallet when Paystack accepts the transfer', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(reply({ recipient_code: 'RCP_1' }) as any)
      .mockResolvedValueOnce(reply({ status: 'pending', transfer_code: 'TRF_1' }) as any);
    const r = await payoutFromWallet({ userId: 'u1', amount: 2000, bank, purpose: 'withdrawal', reason: 'test' });
    expect(r.status).toBe('pending');
    expect(state.balance).toBe(3000);
    expect(state.txns[0].status).toBe('pending');
  });

  it('a suspended customer cannot withdraw, but a closure refund still goes out', async () => {
    state.customerStatus = 'suspended';
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(reply({ recipient_code: 'RCP_1' }) as any)
      .mockResolvedValueOnce(reply({ status: 'pending', transfer_code: 'TRF_1' }) as any);
    await expect(payoutFromWallet({ userId: 'u1', amount: 2000, bank, purpose: 'withdrawal', reason: 'test' })).rejects.toThrow(/frozen/);
    expect(state.balance).toBe(5000);
    expect(fetchSpy).not.toHaveBeenCalled();
    await payoutFromWallet({ userId: 'u1', amount: 2000, bank, purpose: 'account_closure_refund', reason: 'test' });
    expect(state.balance).toBe(3000);
  });

  it('puts the money back when Paystack refuses', async () => {
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(reply({ recipient_code: 'RCP_1' }) as any)
      .mockResolvedValueOnce(reply(null, false) as any);
    await expect(payoutFromWallet({ userId: 'u1', amount: 2000, bank, purpose: 'withdrawal', reason: 'test' })).rejects.toBeInstanceOf(PayoutError);
    expect(state.balance).toBe(5000);
    expect(state.txns[0].status).toBe('failed');
  });

  it('never pays more than the wallet holds', async () => {
    await expect(payoutFromWallet({ userId: 'u1', amount: 9000, bank, purpose: 'withdrawal', reason: 'test' })).rejects.toThrow(/not enough/);
    expect(state.balance).toBe(5000);
  });
});
