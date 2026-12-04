// ============================================================
// Real-time Bike Inventory Helpers
//
// Keeps `stockQuantity` and `availability` in sync whenever bikes are
// purchased outright, applied for on BNPL (or released on rejection),
// or updated by an admin, and broadcasts updates to all connected clients.
// ============================================================
import { EventEmitter } from 'node:events';
import type { BikeAvailability } from '@prisma/client';
import type { TxClient } from './prisma-types';
import { supabaseAdmin } from './supabase';
import logger from './logger';

export interface StockUpdateEvent {
  bikeId: string;
  stockQuantity: number;
  availability: BikeAvailability;
  name?: string;
  updatedAt: string;
}

const globalForBus = globalThis as unknown as {
  __dandoevStockBus?: EventEmitter;
};

export const stockBus: EventEmitter =
  globalForBus.__dandoevStockBus ??
  (() => {
    const emitter = new EventEmitter();
    emitter.setMaxListeners(0);
    return emitter;
  })();

if (process.env.NODE_ENV !== 'production') {
  globalForBus.__dandoevStockBus = stockBus;
}

export class OutOfStockError extends Error {
  constructor(
    message: string,
    public readonly status = 409
  ) {
    super(message);
    this.name = 'OutOfStockError';
  }
}

/**
 * Atomically decrement `stockQuantity` inside a transaction and flip
 * `availability` to `out_of_stock` when stock reaches 0.
 *
 * When `allowPreOrderWithoutStock` is true (BNPL pre-order bikes with 0 stock),
 * stock stays at 0 without throwing.
 */
export async function reserveBikeStock(
  tx: TxClient,
  bikeId: string,
  quantity: number,
  options: { allowPreOrderWithoutStock?: boolean } = {}
): Promise<StockUpdateEvent | null> {
  const bike = await tx.bike.findUnique({
    where: { id: bikeId },
    select: { id: true, name: true, stockQuantity: true, availability: true },
  });
  if (!bike) throw new OutOfStockError('Bike not found', 404);
  if (bike.availability === 'out_of_stock') {
    throw new OutOfStockError(`${bike.name} is sold out`, 409);
  }
  if (bike.availability === 'pre_order' && bike.stockQuantity === 0 && options.allowPreOrderWithoutStock) {
    return null;
  }

  const dec = await tx.bike.updateMany({
    where: {
      id: bikeId,
      availability: { in: options.allowPreOrderWithoutStock ? ['in_stock', 'pre_order'] : ['in_stock'] },
      stockQuantity: { gte: quantity },
    },
    data: { stockQuantity: { decrement: quantity } },
  });

  if (dec.count === 0) {
    throw new OutOfStockError(`${bike.name} is out of stock (only ${bike.stockQuantity} left)`, 409);
  }

  const latest = await tx.bike.findUnique({
    where: { id: bikeId },
    select: { id: true, name: true, stockQuantity: true, availability: true },
  });
  if (!latest) return null;

  let finalAvailability = latest.availability;
  if (latest.stockQuantity <= 0 && latest.availability !== 'out_of_stock') {
    await tx.bike.update({
      where: { id: bikeId },
      data: { availability: 'out_of_stock', stockQuantity: 0 },
    });
    finalAvailability = 'out_of_stock';
  }

  return {
    bikeId: latest.id,
    name: latest.name,
    stockQuantity: Math.max(0, latest.stockQuantity),
    availability: finalAvailability,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Restore bike stock (e.g. when a BNPL application is rejected or order cancelled).
 */
export async function releaseBikeStock(
  tx: TxClient,
  bikeId: string,
  quantity: number
): Promise<StockUpdateEvent | null> {
  const existing = await tx.bike.findUnique({
    where: { id: bikeId },
    select: { id: true, name: true, stockQuantity: true, availability: true },
  });
  if (!existing) return null;

  const nextQty = existing.stockQuantity + quantity;
  const nextAvailability: BikeAvailability =
    existing.availability === 'out_of_stock' && nextQty > 0 ? 'in_stock' : existing.availability;

  const updated = await tx.bike.update({
    where: { id: bikeId },
    data: { stockQuantity: nextQty, availability: nextAvailability },
    select: { id: true, name: true, stockQuantity: true, availability: true },
  });

  return {
    bikeId: updated.id,
    name: updated.name,
    stockQuantity: updated.stockQuantity,
    availability: updated.availability,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Push stock updates to both the in-process SSE bus (for web EventSource clients)
 * and Supabase Realtime channel `inventory:bikes` (for mobile & distributed clients).
 */
export async function broadcastStockUpdates(updates: (StockUpdateEvent | null | undefined)[]): Promise<void> {
  const clean = updates.filter((u): u is StockUpdateEvent => !!u);
  if (clean.length === 0) return;

  for (const u of clean) {
    stockBus.emit('stock_updated', u);
  }

  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return;
  }

  try {
    const channel = supabaseAdmin.channel('inventory:bikes');
    await channel.send({
      type: 'broadcast',
      event: 'stock_updated',
      payload: { updates: clean },
    });
  } catch (err: any) {
    logger.warn({ error: err?.message }, 'Supabase inventory broadcast failed');
  }
}
