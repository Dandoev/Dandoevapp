import { NextRequest, NextResponse } from 'next/server';
import { withAuth, withIdempotency, withValidation, type ApiContext } from '@/lib/api-handler';
import { createOrderSchema, type CreateOrderInput } from '@/lib/schemas';
import prisma from '@/lib/prisma';
import { colourGone, orderedColour } from '@/lib/bike-colours';
import logger from '@/lib/logger';
import { type TxClient } from '@/lib/prisma-types';
import { getLoanTerms } from '@/lib/loan-settings';
import { outrightDeliveryFeeFor, outrightFeesFor } from '@/lib/loan-terms';
import { broadcastStockUpdates, OutOfStockError, reserveBikeStock, type StockUpdateEvent } from '@/lib/inventory';
import { releaseExpiredOrders } from '@/lib/order-expiry';

/**
 * GET /api/orders — List orders for authenticated user (or all for admins)
 */
export const GET = withAuth(
  async (req: NextRequest, ctx: ApiContext) => {
    try {
      // Unpaid orders past their hold time are cancelled first, so the app never shows them as pending.
      await releaseExpiredOrders().catch(() => null);
      // Everyone's orders only for staff asking with ?scope=all (admin dashboard); otherwise your own.
      const isAdmin = ['super_admin', 'operations_admin'].includes(ctx.user.role) && req.nextUrl.searchParams.get('scope') === 'all';
      const orders = await prisma.order.findMany({
        where: isAdmin ? {} : { userId: ctx.user.sub },
        include: {
          bike: { select: { name: true, brand: true, images: true } },
        },
        orderBy: { createdAt: 'desc' },
      });

      return NextResponse.json({ success: true, data: orders });
    } catch (error) {
      logger.error({ error }, 'Failed to fetch orders');
      return NextResponse.json({ error: 'Failed to fetch orders' }, { status: 500 });
    }
  }
);

/**
 * POST /api/orders — Create a new order
 */
export const POST = withAuth(
  withIdempotency(
    withValidation(
      createOrderSchema,
      async (req: NextRequest, ctx: ApiContext & { validatedBody: CreateOrderInput }) => {
        const log = logger.child({ requestId: ctx.requestId, route: 'orders' });
        const data = ctx.validatedBody;

        try {
          // ---- Normalize single item or cart items ----
          const rawItems = data.items?.length
            ? data.items
            : data.bikeId
              ? [{ bikeId: data.bikeId, quantity: data.quantity, color: data.color }]
              : [];
          const qtyByBike = new Map<string, number>();
          for (const item of rawItems) {
            qtyByBike.set(item.bikeId, (qtyByBike.get(item.bikeId) ?? 0) + item.quantity);
          }
          if (qtyByBike.size === 0) {
            return NextResponse.json({ error: 'Add at least one bike to your order' }, { status: 400 });
          }

          if (data.loanId && qtyByBike.size > 1) {
            return NextResponse.json({ error: 'Buy Now, Pay Later orders apply to one bike at a time' }, { status: 400 });
          }

          // Unpaid orders past their hold time give their bikes back first.
          await releaseExpiredOrders().catch((error) => log.error({ error }, 'Releasing unpaid orders failed'));

          const bikes = await prisma.bike.findMany({
            where: { id: { in: [...qtyByBike.keys()] } },
          });
          const bikeMap = new Map(bikes.map((b) => [b.id, b]));

          for (const [bikeId, qty] of qtyByBike.entries()) {
            const bike = bikeMap.get(bikeId);
            if (!bike) {
              return NextResponse.json({ error: 'One of the selected bikes was not found' }, { status: 404 });
            }
            // Pre-order (bought outright): any quantity, the company orders the bikes in.
            if (bike.availability === 'pre_order' && !data.loanId) continue;
            if (bike.availability !== 'in_stock' || bike.stockQuantity < 1) {
              return NextResponse.json({ error: `${bike.name} is sold out.`, code: 'OUT_OF_STOCK', bikeId, available: 0 }, { status: 409 });
            }
            if (bike.stockQuantity < qty) {
              return NextResponse.json(
                {
                  error: `Only ${bike.stockQuantity} ${bike.name} left. Reduce the quantity to ${bike.stockQuantity} or less.`,
                  code: 'NOT_ENOUGH_STOCK', bikeId, available: bike.stockQuantity,
                },
                { status: 409 }
              );
            }
          }

          let planColour: string | null = null;
          if (data.loanId) {
            const loan = await prisma.loan.findUnique({ where: { id: data.loanId }, select: { userId: true, bikeColor: true } });
            if (!loan || loan.userId !== ctx.user.sub) {
              return NextResponse.json({ error: 'Plan not found' }, { status: 404 });
            }
            planColour = loan.bikeColor;
          }

          // One order per bike and colour (the same bike and colour twice is merged). Stock was
          // checked above on each bike's total, whatever the colours.
          const lines = new Map<string, { bikeId: string; quantity: number; bikeColor: string | null }>();
          for (const item of rawItems) {
            const bike = bikeMap.get(item.bikeId)!;
            const wanted = item.color;
            // A plan keeps the colour it was applied for, even if staff have since taken it off the list.
            const bikeColor = planColour ?? orderedColour(bike.colors, wanted);
            if (bikeColor === undefined) {
              return NextResponse.json({ error: colourGone(bike.name, bike.colors, wanted!), code: 'COLOUR_GONE', bikeId: bike.id }, { status: 409 });
            }
            const key = JSON.stringify([item.bikeId, bikeColor]);
            const line = lines.get(key);
            if (line) line.quantity += item.quantity;
            else lines.set(key, { bikeId: item.bikeId, quantity: item.quantity, bikeColor });
          }
          if (data.loanId && lines.size > 1) {
            return NextResponse.json({ error: 'Choose one colour for a Buy Now, Pay Later bike' }, { status: 400 });
          }

          // Plan orders carry their delivery fee in the plan; outright orders (single or cart) pay it once here.
          const terms = await getLoanTerms();
          const deliveryFee = data.loanId ? 0 : outrightDeliveryFeeFor(data.deliveryType, data.deliveryState, terms);
          // Outright: insurance and the processing fee, where the admin has them on (plan orders carry them in the plan).
          // The processing fee is charged once per checkout: on the first order of a cart.
          const feesFor = (unitPrice: number, quantity: number, first: boolean) =>
            data.loanId ? { insurance: 0, processingFee: 0 } : outrightFeesFor(unitPrice, quantity, terms, first);
          const entries = [...lines.values()];
          const cartTag = qtyByBike.size > 1 ? `Cart checkout (${qtyByBike.size} products)` : null;
          const noteText = [cartTag, data.notes].filter(Boolean).join(' — ') || null;

          // ---- Create order(s) and decrement stock atomically ----
          const stockUpdates: StockUpdateEvent[] = [];
          const orders = await prisma.$transaction(async (tx: TxClient) => {
            const created = [];
            for (let i = 0; i < entries.length; i++) {
              const { bikeId, quantity, bikeColor } = entries[i];
              const bike = bikeMap.get(bikeId)!;
              const unitPrice = Number(bike.price);
              const feeForOrder = i === 0 ? deliveryFee : 0;
              const extra = feesFor(unitPrice, quantity, i === 0);
              const totalAmount = unitPrice * quantity + extra.insurance + extra.processingFee + feeForOrder;
              const isPreorder = !data.loanId && bike.availability === 'pre_order';

              // Reserve stock & auto-mark out_of_stock if quantity hits 0 (for outright purchases;
              // BNPL orders attached to a loan already reserved stock at application time).
              // Pre-orders reserve nothing.
              if (!data.loanId && !isPreorder) {
                const upd = await reserveBikeStock(tx, bikeId, quantity);
                if (upd) stockUpdates.push(upd);
              }

              const newOrder = await tx.order.create({
                data: {
                  userId: ctx.user.sub,
                  bikeId,
                  quantity,
                  bikeColor,
                  unitPrice,
                  totalAmount,
                  deliveryFee: feeForOrder,
                  insuranceFee: extra.insurance,
                  processingFee: extra.processingFee,
                  deliveryType: data.deliveryType,
                  paymentMethod: data.paymentMethod,
                  status: 'pending',
                  deliveryAddress: data.deliveryType === 'home' ? data.deliveryAddress : null,
                  deliveryCity: data.deliveryType === 'home' ? data.deliveryCity : null,
                  deliveryState: data.deliveryType === 'home' ? data.deliveryState : null,
                  deliveryPhone: data.deliveryPhone,
                  loanId: data.loanId || null,
                  notes: noteText,
                  isPreorder,
                },
              });

              created.push(newOrder);
            }
            return created;
          });

          await broadcastStockUpdates(stockUpdates);

          const subtotal = entries.reduce((sum, l) => sum + Number(bikeMap.get(l.bikeId)!.price) * l.quantity, 0);
          const fees = entries.reduce(
            (sum, l, i) => {
              const f = feesFor(Number(bikeMap.get(l.bikeId)!.price), l.quantity, i === 0);
              return { insurance: sum.insurance + f.insurance, processingFee: sum.processingFee + f.processingFee };
            },
            { insurance: 0, processingFee: 0 }
          );
          const grandTotal = subtotal + fees.insurance + fees.processingFee + deliveryFee;

          log.info({ orderIds: orders.map((o) => o.id), count: orders.length }, 'Order(s) created');

          return NextResponse.json(
            {
              success: true,
              orderId: orders[0].id,
              orderIds: orders.map((o) => o.id),
              subtotal,
              // What the customer pays: always use these, never a total worked out on the device.
              totalAmount: grandTotal,
              deliveryFee,
              insuranceFee: fees.insurance,
              processingFee: fees.processingFee,
              message: orders.length > 1 ? `${orders.length} cart orders created` : 'Order created successfully',
            },
            { status: 201 }
          );
        } catch (error) {
          if (error instanceof OutOfStockError) {
            return NextResponse.json({ error: error.message }, { status: error.status });
          }
          log.error({ error }, 'Order creation error');
          return NextResponse.json({ error: 'Failed to process order' }, { status: 500 });
        }
      }
    )
  )
);
