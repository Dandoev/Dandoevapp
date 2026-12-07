import { describe, it, expect, vi, beforeEach } from 'vitest';

const state = {
  txRecord: null as any,
  orders: [] as { id: string; totalAmount: number; status: string; notes?: string | null; bikeId?: string; quantity?: number; bike?: { name: string } }[],
  walletCredited: 0,
  updatedOrderIds: [] as string[],
  stock: 5,
};

const tx = {
  paymentTransaction: {
    updateMany: async () => ({ count: 1 }),
  },
  order: {
    findMany: async ({ where }: any) => state.orders.filter((o) =>
      where.id.in.includes(o.id) && (where.status === undefined || o.status === where.status) && (where.notes === undefined || o.notes === where.notes)),
    update: async ({ where, data }: any) => { const o = state.orders.find((x) => x.id === where.id)!; Object.assign(o, data); return o; },
    updateMany: async ({ where, data }: any) => {
      const matched = state.orders.filter((o) => where.id.in.includes(o.id) && o.status === where.status);
      matched.forEach((o) => {
        o.status = data.status;
        state.updatedOrderIds.push(o.id);
      });
      return { count: matched.length };
    },
  },
  notification: { create: async () => ({}) },
  bike: {
    findUnique: async () => ({ id: 'b1', name: 'G90', stockQuantity: state.stock, availability: state.stock > 0 ? 'in_stock' : 'out_of_stock' }),
    updateMany: async ({ where, data }: any) => {
      if (state.stock < where.stockQuantity.gte) return { count: 0 };
      state.stock -= data.stockQuantity.decrement;
      return { count: 1 };
    },
    update: async () => ({}),
  },
};

vi.mock('@/lib/prisma', () => ({
  default: {
    paymentTransaction: { findFirst: async () => state.txRecord },
    $transaction: async (fn: any) => fn(tx),
  },
}));
vi.mock('@/lib/wallet', () => ({
  creditMainWallet: async (_tx: any, _u: string, amount: number) => { state.walletCredited += amount; },
  creditLockedSavings: async () => {},
}));
vi.mock('@/lib/customer-notice', () => ({
  naira: (n: number) => `₦${n}`,
  pushNotices: () => {},
  saveNotice: async () => {},
}));
vi.mock('@/lib/logger', () => ({
  default: { child: () => ({ info: () => {}, warn: () => {}, error: () => {} }) },
}));

import { settleSuccessfulCharge } from '@/lib/payment-settlement';

beforeEach(() => {
  state.walletCredited = 0;
  state.updatedOrderIds = [];
  state.stock = 5;
  state.orders = [
    { id: 'ord-1', totalAmount: 830_000, status: 'pending' },
    { id: 'ord-2', totalAmount: 900_000, status: 'pending' },
  ];
  state.txRecord = {
    id: 'tx-1',
    userId: 'user-1',
    orderId: 'ord-1',
    repaymentId: null,
    metadata: { orderIds: ['ord-1', 'ord-2'], purpose: 'outright_cart_purchase' },
  };
});

describe('cart payment settlement', () => {
  it('confirms all orders in the cart when the combined total is paid', async () => {
    const res = await settleSuccessfulCharge({
      reference: 'ref-1',
      status: 'success',
      amount: 1_730_000 * 100, // kobo
    });
    expect(res).toEqual({ applied: true, kind: 'order' });
    expect(state.updatedOrderIds).toEqual(['ord-1', 'ord-2']);
    expect(state.orders.every((o) => o.status === 'confirmed')).toBe(true);
    expect(state.walletCredited).toBe(0);
  });

  it('credits wallet instead of confirming if paid amount is short of combined cart total', async () => {
    const res = await settleSuccessfulCharge({
      reference: 'ref-2',
      status: 'success',
      amount: 830_000 * 100,
    });
    expect(res).toEqual({ applied: true, kind: 'wallet_topup' });
    expect(state.updatedOrderIds).toEqual([]);
    expect(state.orders.every((o) => o.status === 'pending')).toBe(true);
    expect(state.walletCredited).toBe(830_000);
  });
});

import { EXPIRED_NOTE } from '@/lib/order-expiry';

describe('payment for an order whose hold time ran out', () => {
  beforeEach(() => {
    state.orders = [{ id: 'ord-1', totalAmount: 830_000, status: 'cancelled', notes: EXPIRED_NOTE, bikeId: 'b1', quantity: 2, bike: { name: 'G90' } }];
    state.txRecord = { id: 'tx-1', userId: 'user-1', orderId: 'ord-1', repaymentId: null, metadata: { orderIds: ['ord-1'] } };
  });

  it('takes the bikes again and confirms the order when they are still in stock', async () => {
    state.stock = 3;
    const res = await settleSuccessfulCharge({ reference: 'ref-3', status: 'success', amount: 830_000 * 100 });
    expect(res).toEqual({ applied: true, kind: 'order' });
    expect(state.orders[0].status).toBe('confirmed');
    expect(state.stock).toBe(1);
    expect(state.walletCredited).toBe(0);
  });

  it('puts the money in the wallet when the bikes have sold out meanwhile', async () => {
    state.stock = 1;
    await settleSuccessfulCharge({ reference: 'ref-4', status: 'success', amount: 830_000 * 100 });
    expect(state.orders[0].status).toBe('cancelled');
    expect(state.walletCredited).toBe(830_000);
    expect(state.stock).toBe(1);
  });
});
