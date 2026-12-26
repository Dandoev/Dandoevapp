import { NextRequest, NextResponse } from 'next/server';
import { withRoles, withValidation } from '@/lib/api-handler';
import { createBikeSchema } from '@/lib/schemas';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { broadcastStockUpdates } from '@/lib/inventory';

// ---- GET: List all bikes for admin ----
const getHandler = async (req: NextRequest) => {
  try {
    const [bikes, unpaid, plans] = await Promise.all([
      prisma.bike.findMany({ orderBy: { createdAt: 'desc' } }),
      // What is holding each bike's stock: unpaid outright orders (pre-orders hold none)...
      prisma.order.groupBy({ by: ['bikeId'], where: { status: 'pending', loanId: null, isPreorder: false }, _sum: { quantity: true }, _count: { _all: true } }),
      // ...and payment-plan applications, which reserve a bike when made, until rejected or handed over.
      prisma.loan.groupBy({ by: ['bikeId', 'status'], where: { status: { in: ['pending', 'under_review', 'approved'] } }, _count: { _all: true } }),
    ]);
    const held = (bikeId: string) => {
      const o = unpaid.find((u) => u.bikeId === bikeId);
      const p = plans.filter((l) => l.bikeId === bikeId);
      return {
        unpaidOrders: o?._count._all ?? 0,
        unpaidOrderBikes: o?._sum.quantity ?? 0,
        applicationsUnderReview: p.filter((l) => l.status !== 'approved').reduce((s, l) => s + l._count._all, 0),
        approvedAwaitingHandover: p.find((l) => l.status === 'approved')?._count._all ?? 0,
      };
    };
    return NextResponse.json(bikes.map((b) => ({ ...b, held: held(b.id) })));
  } catch (error) {
    logger.error({ error }, 'Failed to fetch bikes for admin');
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
};

// ---- POST: Create New Bike ----
const postHandler = withValidation(createBikeSchema, async (req, ctx) => {
  const log = logger.child({ requestId: ctx.requestId, action: 'create_bike' });
  const data = ctx.validatedBody;

  try {
    const availability =
      data.stockQuantity <= 0 && data.availability === 'in_stock' ? 'out_of_stock' : data.availability;

    const bike = await prisma.bike.create({
      data: {
        name: data.name,
        brand: data.brand,
        model: data.model || null,
        description: data.description || null,
        price: data.price, // Prisma Decimal converts automatically from number
        category: data.category || null,
        stockQuantity: data.stockQuantity,
        availability,
        bnplEligible: data.bnplEligible,
        bnplMinDownPayment: data.bnplMinDownPayment,
        features: data.features || [],
        colors: data.colors || [],
        motorPower: data.motorPower ?? null,
        batteryCapacity: data.batteryCapacity ?? null,
        batteryVolts: data.batteryVolts || null,
        tyres: data.tyres || null,
        brakes: data.brakes || null,
        dashboard: data.dashboard || null,
        maxLoadKg: data.maxLoadKg || null,
        rangeKm: data.rangeKm ?? null,
        topSpeed: data.topSpeed ?? null,
        weight: data.weight ?? null,
        chargingTime: data.chargingTime ?? null,
        warranty: data.warranty || null,
        images: [], // added afterwards via POST /api/admin/bikes/[id]/images
      },
    });

    log.info({ bikeId: bike.id }, 'Bike created successfully');

    // Optional: Log to audit_logs
    await prisma.auditLog.create({
      data: {
        userId: ctx.user.sub,
        action: 'CREATED_BIKE',
        resource: 'bike',
        resourceId: bike.id,
        details: `Created bike: ${bike.name}`,
      },
    });

    await broadcastStockUpdates([
      {
        bikeId: bike.id,
        name: bike.name,
        stockQuantity: bike.stockQuantity,
        availability: bike.availability,
        updatedAt: bike.updatedAt.toISOString(),
      },
    ]);

    return NextResponse.json(bike, { status: 201 });
  } catch (error) {
    log.error({ error }, 'Failed to create bike');
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
});

// Chain with Roles auth
export const GET = withRoles(['super_admin', 'operations_admin'], getHandler);
export const POST = withRoles(['super_admin', 'operations_admin'], postHandler);
