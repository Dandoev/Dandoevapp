import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { releaseExpiredOrders } from '@/lib/order-expiry';
import { brandBikes } from '@/lib/bike-badge';
import { withSpecs } from '@/lib/bike-specs';

/**
 * GET /api/bikes — public catalogue for the mobile app.
 * Lists bikes customers can buy, with only the fields the shop needs.
 * The mobile app applies for a loan with these real bike IDs.
 */
export async function GET() {
  // Bikes held by unpaid orders past their hold time go back on sale before stock is shown.
  await releaseExpiredOrders().catch(() => null);
  try {
    const bikes = await prisma.bike.findMany({
      orderBy: { createdAt: 'desc' },
      select: {
        id: true,
        name: true,
        brand: true,
        model: true,
        description: true,
        price: true,
        images: true,
        category: true,
        rangeKm: true,
        topSpeed: true,
        chargingTime: true,
        motorPower: true,
        availability: true,
        bnplEligible: true,
        features: true,
        // Also used by the website catalogue
        batteryCapacity: true,
        batteryVolts: true, tyres: true, brakes: true, dashboard: true, maxLoadKg: true,
        weight: true,
        warranty: true,
        colors: true,
        stockQuantity: true,
        rating: true,
        reviewCount: true,
        bnplMinDownPayment: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    // Photos with the DandoEv badge on them, when it's switched on.
    return NextResponse.json({ success: true, data: (await brandBikes(bikes)).map(withSpecs) });
  } catch (error) {
    logger.error({ error }, 'Failed to list bikes');
    return NextResponse.json({ error: 'Failed to load bikes' }, { status: 500 });
  }
}
