// ============================================================
// Unpaid outright orders hold their bikes for a short time only.
// Stock is reserved when an outright order is created; if it isn't paid within
// ORDER_HOLD_MINUTES the order is cancelled and the bikes go back on sale.
// A payment that still arrives later is handled in payment-settlement
// (bikes reserved again if any are left, otherwise the money goes to the wallet).
// Pre-orders reserve no stock, so they never expire here.
// ============================================================
import prisma from './prisma';
import logger from './logger';
import { broadcastStockUpdates, releaseBikeStock, type StockUpdateEvent } from './inventory';

export const ORDER_HOLD_MINUTES = 30;

/** Marks an order the customer cancelled before paying (a payment that still arrives goes to their wallet). */
export const CUSTOMER_CANCELLED_NOTE = 'Cancelled by the customer before paying.';

/** Marks an order cancelled by this job (late payments look for it). */
export const EXPIRED_NOTE = 'Not paid within 30 minutes: bikes released.';

/**
 * Orders from before 6 Dec 2026 were created by older code (cart lines stored elsewhere),
 * so their stock can't be returned reliably: staff cancel those by hand.
 */
const EXPIRES_FROM = new Date('2026-12-06T00:00:00Z');

let lastRun = 0;

/** Cancel unpaid outright orders older than the hold time and put their bikes back on sale. */
export async function releaseExpiredOrders(force = false): Promise<number> {
  // Called on busy routes: at most once a minute per server.
  if (!force && Date.now() - lastRun < 60_000) return 0;
  lastRun = Date.now();

  const stale = await prisma.order.findMany({
    where: {
      status: 'pending',
      loanId: null,
      isPreorder: false,
      createdAt: { gte: EXPIRES_FROM, lt: new Date(Date.now() - ORDER_HOLD_MINUTES * 60_000) },
      transactions: { none: { status: 'success' } },
    },
    select: { id: true, bikeId: true, quantity: true },
    take: 100,
  });

  const updates: StockUpdateEvent[] = [];
  let released = 0;
  for (const o of stale) {
    const upd = await prisma.$transaction(async (tx) => {
      const done = await tx.order.updateMany({
        where: { id: o.id, status: 'pending' },
        data: { status: 'cancelled', notes: EXPIRED_NOTE },
      });
      return done.count ? releaseBikeStock(tx, o.bikeId, o.quantity) : null;
    }).catch((error) => {
      logger.error({ orderId: o.id, error: (error as Error).message }, 'Releasing an unpaid order failed');
      return null;
    });
    if (upd) { updates.push(upd); released++; }
  }
  if (released) {
    await broadcastStockUpdates(updates);
    logger.info({ released }, 'Unpaid orders expired: bikes back on sale');
  }
  return released;
}
