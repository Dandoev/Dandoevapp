import { describe, it, expect, vi, beforeEach } from 'vitest';

const { sendMock, removeChannelMock } = vi.hoisted(() => ({
  sendMock: vi.fn().mockResolvedValue('ok'),
  removeChannelMock: vi.fn().mockResolvedValue('ok'),
}));

vi.mock('@/lib/supabase', () => ({
  supabaseAdmin: {
    channel: vi.fn(() => ({
      send: sendMock,
    })),
    removeChannel: removeChannelMock,
  },
}));

import {
  OutOfStockError,
  broadcastStockUpdates,
  releaseBikeStock,
  reserveBikeStock,
  stockBus,
  type StockUpdateEvent,
} from '@/lib/inventory';

type FakeBike = {
  id: string;
  name: string;
  stockQuantity: number;
  availability: 'in_stock' | 'out_of_stock' | 'pre_order';
};

function createFakeTx(initialBike: FakeBike | null) {
  let bike = initialBike ? { ...initialBike } : null;

  const tx = {
    bike: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        if (!bike || bike.id !== where.id) return null;
        return { ...bike };
      },
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: string; stockQuantity?: { gte?: number } };
        data: { stockQuantity?: { decrement?: number; increment?: number } };
      }) => {
        if (!bike || bike.id !== where.id) return { count: 0 };
        const minRequired = where.stockQuantity?.gte;
        if (typeof minRequired === 'number' && bike.stockQuantity < minRequired) {
          return { count: 0 };
        }
        if (typeof data.stockQuantity?.decrement === 'number') {
          bike.stockQuantity -= data.stockQuantity.decrement;
        }
        if (typeof data.stockQuantity?.increment === 'number') {
          bike.stockQuantity += data.stockQuantity.increment;
        }
        return { count: 1 };
      },
      update: async ({
        where,
        data,
      }: {
        where: { id: string };
        data: Partial<Pick<FakeBike, 'availability'>> & {
          stockQuantity?: number | { increment?: number; decrement?: number };
        };
      }) => {
        if (!bike || bike.id !== where.id) {
          throw new Error('Bike not found');
        }
        if (data.availability) {
          bike.availability = data.availability;
        }
        if (typeof data.stockQuantity === 'number') {
          bike.stockQuantity = data.stockQuantity;
        } else if (data.stockQuantity && typeof data.stockQuantity === 'object') {
          if (typeof data.stockQuantity.increment === 'number') {
            bike.stockQuantity += data.stockQuantity.increment;
          }
          if (typeof data.stockQuantity.decrement === 'number') {
            bike.stockQuantity -= data.stockQuantity.decrement;
          }
        }
        return { ...bike };
      },
    },
    get currentBike() {
      return bike ? { ...bike } : null;
    },
  };

  return tx;
}

describe('inventory stock reservation & release', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stockBus.removeAllListeners('stock_updated');
  });

  it('decrements stock atomically from 20 to 19 and keeps availability in_stock', async () => {
    const tx = createFakeTx({
      id: 'bike-1',
      name: 'Dando Cargo Pro',
      stockQuantity: 20,
      availability: 'in_stock',
    });

    const event = await reserveBikeStock(tx as never, 'bike-1', 1);

    expect(event).not.toBeNull();
    expect(event?.bikeId).toBe('bike-1');
    expect(event?.stockQuantity).toBe(19);
    expect(event?.availability).toBe('in_stock');
    expect(tx.currentBike?.stockQuantity).toBe(19);
    expect(tx.currentBike?.availability).toBe('in_stock');
  });

  it('flips availability to out_of_stock automatically when the last unit is reserved', async () => {
    const tx = createFakeTx({
      id: 'bike-1',
      name: 'Dando Cargo Pro',
      stockQuantity: 1,
      availability: 'in_stock',
    });

    const event = await reserveBikeStock(tx as never, 'bike-1', 1);

    expect(event?.stockQuantity).toBe(0);
    expect(event?.availability).toBe('out_of_stock');
    expect(tx.currentBike?.stockQuantity).toBe(0);
    expect(tx.currentBike?.availability).toBe('out_of_stock');
  });

  it('throws OutOfStockError when bike is out of stock or quantity exceeds remaining stock', async () => {
    const emptyTx = createFakeTx({
      id: 'bike-1',
      name: 'Dando Cargo Pro',
      stockQuantity: 0,
      availability: 'out_of_stock',
    });

    await expect(reserveBikeStock(emptyTx as never, 'bike-1', 1)).rejects.toBeInstanceOf(
      OutOfStockError
    );

    const lowTx = createFakeTx({
      id: 'bike-2',
      name: 'Dando Swift',
      stockQuantity: 2,
      availability: 'in_stock',
    });

    await expect(reserveBikeStock(lowTx as never, 'bike-2', 3)).rejects.toBeInstanceOf(
      OutOfStockError
    );
    expect(lowTx.currentBike?.stockQuantity).toBe(2);
  });

  it('allows pre_order BNPL reservation with zero stock when allowPreOrderWithoutStock is true', async () => {
    const tx = createFakeTx({
      id: 'bike-pre',
      name: 'Dando Horizon Pre',
      stockQuantity: 0,
      availability: 'pre_order',
    });

    const event = await reserveBikeStock(tx as never, 'bike-pre', 1, {
      allowPreOrderWithoutStock: true,
    });

    expect(event).toBeNull();
    expect(tx.currentBike?.stockQuantity).toBe(0);
    expect(tx.currentBike?.availability).toBe('pre_order');
  });

  it('restores stock on releaseBikeStock and flips out_of_stock back to in_stock', async () => {
    const tx = createFakeTx({
      id: 'bike-1',
      name: 'Dando Cargo Pro',
      stockQuantity: 0,
      availability: 'out_of_stock',
    });

    const event = await releaseBikeStock(tx as never, 'bike-1', 1);

    expect(event?.stockQuantity).toBe(1);
    expect(event?.availability).toBe('in_stock');
    expect(tx.currentBike?.stockQuantity).toBe(1);
    expect(tx.currentBike?.availability).toBe('in_stock');
  });

  it('emits stock_updated events on stockBus when broadcasting updates', async () => {
    const received: StockUpdateEvent[] = [];
    stockBus.on('stock_updated', (ev: StockUpdateEvent) => received.push(ev));

    const update: StockUpdateEvent = {
      bikeId: 'bike-1',
      name: 'Dando Cargo Pro',
      stockQuantity: 19,
      availability: 'in_stock',
      updatedAt: new Date().toISOString(),
    };

    await broadcastStockUpdates([null, undefined, update]);

    expect(received).toHaveLength(1);
    expect(received[0]).toEqual(update);
  });
});
