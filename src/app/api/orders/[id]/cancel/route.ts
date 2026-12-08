import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { broadcastStockUpdates, releaseBikeStock } from '@/lib/inventory';
import { CUSTOMER_CANCELLED_NOTE } from '@/lib/order-expiry';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/**
 * POST /api/orders/:id/cancel
 * The customer cancels an outright order (or pre-order) they haven't paid for. Its bikes go
 * back on sale. Orders on a payment plan, and anything already paid, can't be cancelled here.
 */
export const POST = withAuth(async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const order = await prisma.order.findUnique({
    where: { id },
    select: { id: true, userId: true, status: true, loanId: true, isPreorder: true, bikeId: true, quantity: true, transactions: { where: { status: 'success' }, select: { id: true } } },
  });
  if (!order || order.userId !== ctx.user.sub) return NextResponse.json({ error: 'Order not found' }, { status: 404 });
  if (order.loanId) return NextResponse.json({ error: 'This bike is on a payment plan. Contact us to change it.' }, { status: 409 });
  if (order.status !== 'pending' || order.transactions.length) {
    return NextResponse.json({ error: order.status === 'cancelled' ? 'This order is already cancelled.' : "This order is paid for, so it can't be cancelled here. Contact us and we'll help." }, { status: 409 });
  }

  try {
    const stock = await prisma.$transaction(async (tx) => {
      const done = await tx.order.updateMany({ where: { id, status: 'pending' }, data: { status: 'cancelled', notes: CUSTOMER_CANCELLED_NOTE } });
      if (!done.count) return null;
      // Pre-orders reserved nothing; the rest put their bikes back on sale.
      return order.isPreorder ? null : releaseBikeStock(tx, order.bikeId, order.quantity);
    });
    await broadcastStockUpdates([stock]);
    await prisma.auditLog.create({
      data: { userId: ctx.user.sub, action: 'order_cancelled_by_customer', resource: 'order', resourceId: id, details: 'Unpaid order cancelled by the customer.' },
    }).catch(() => null);
    return NextResponse.json({ success: true, message: 'Order cancelled.' });
  } catch (error) {
    logger.error({ error: (error as Error).message, orderId: id }, 'Cancelling an order failed');
    return NextResponse.json({ error: 'Could not cancel the order. Please try again.' }, { status: 500 });
  }
});
