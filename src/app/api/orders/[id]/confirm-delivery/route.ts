import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { capturedLocationSchema } from '@/lib/location';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { startRepayments, notifyPlanStarted, PLAN_START_TX } from '@/lib/plan-start';
import { assertDirectDebitForHandover, DirectDebitError } from '@/lib/direct-debit';

const confirmDeliverySchema = z.object({
  location: capturedLocationSchema.optional(),
});

type Context = ApiContext & { validatedBody: z.infer<typeof confirmDeliverySchema> };

/**
 * POST /api/orders/[id]/confirm-delivery
 * The customer confirms they received their bike. If they allowed it, the
 * handover location is recorded once as proof of delivery.
 */
export const POST = withAuth(
  withValidation(confirmDeliverySchema, async (req: NextRequest, ctx: Context) => {
    const { id } = await ctx.params;
    const { location } = ctx.validatedBody;
    const log = logger.child({ requestId: ctx.requestId, route: 'orders/[id]/confirm-delivery', orderId: id });

    try {
      const order = await prisma.order.findUnique({
        where: { id },
        select: { id: true, userId: true, status: true, loanId: true },
      });

      if (!order || order.userId !== ctx.user.sub) {
        return NextResponse.json({ error: 'Order not found' }, { status: 404 });
      }
      if (order.status === 'delivered') {
        return NextResponse.json({ error: 'This order is already marked as delivered.' }, { status: 409 });
      }
      if (order.status !== 'shipped') {
        return NextResponse.json({ error: 'This order has not been shipped yet.' }, { status: 409 });
      }

      // A plan bike: the rider must have approved their direct debit first (Admin → Loan Settings).
      if (order.loanId) {
        try {
          await assertDirectDebitForHandover(order.userId, 'rider');
        } catch (e) {
          if (e instanceof DirectDebitError) return NextResponse.json({ error: e.message }, { status: e.status });
          throw e;
        }
      }

      const started = await prisma.$transaction(async (tx) => {
        await tx.order.update({ where: { id }, data: { status: 'delivered' } });

        // A bike on a payment plan: repayments start today, the day they received it.
        const plan = order.loanId ? await startRepayments(tx, order.loanId) : null;

        if (location) {
          await tx.locationCheckpoint.create({
            data: {
              userId: ctx.user.sub,
              orderId: id,
              loanId: order.loanId,
              source: 'delivery',
              latitude: location.latitude,
              longitude: location.longitude,
              accuracyMeters: location.accuracy ?? null,
            },
          });
        }

        // They just did this themselves, so it goes in Activity without a push.
        await tx.notification.create({
          data: {
            userId: ctx.user.sub,
            type: 'order_delivered',
            title: 'Delivery confirmed',
            message: order.loanId
              ? 'Enjoy your new bike. Your payments start today, and you can see them in the app.'
              : 'Enjoy your new bike. Thanks for choosing DandoEv.',
          },
        });

        await tx.auditLog.create({
          data: {
            userId: ctx.user.sub,
            action: 'delivery_confirmed',
            resource: 'order',
            resourceId: id,
            details: location ? 'Customer confirmed delivery with location.' : 'Customer confirmed delivery without location.',
          },
        });
        return plan;
      }, PLAN_START_TX);
      await notifyPlanStarted(started);

      log.info({ withLocation: !!location }, 'Delivery confirmed');
      return NextResponse.json({ success: true, message: 'Thanks! Your delivery has been confirmed.' });
    } catch (error: any) {
      log.error({ error: error.message }, 'Failed to confirm delivery');
      return NextResponse.json({ error: 'Failed to confirm delivery. Please try again.' }, { status: 500 });
    }
  })
);
