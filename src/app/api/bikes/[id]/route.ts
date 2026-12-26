import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { releaseExpiredOrders } from '@/lib/order-expiry';
import { brandBikes } from '@/lib/bike-badge';
import { withSpecs } from '@/lib/bike-specs';

/**
 * GET /api/bikes/[id] — one bike for the product page, checkout and BNPL application.
 * Out-of-stock bikes are returned too, so their page can say so.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return NextResponse.json({ error: 'Bike not found' }, { status: 404 });

  // Bikes held by unpaid orders past their hold time go back on sale before stock is shown.
  await releaseExpiredOrders().catch(() => null);
  try {
    const bike = await prisma.bike.findUnique({
      where: { id },
      select: {
        id: true, name: true, brand: true, model: true, description: true, price: true, images: true,
        category: true, motorPower: true, batteryCapacity: true, rangeKm: true, topSpeed: true, weight: true,
        chargingTime: true, warranty: true, colors: true, availability: true, bnplEligible: true,
        bnplMinDownPayment: true, stockQuantity: true, rating: true, reviewCount: true, features: true,
        batteryVolts: true, tyres: true, brakes: true, dashboard: true, maxLoadKg: true,
        createdAt: true, updatedAt: true,
      },
    });
    if (!bike) return NextResponse.json({ error: 'Bike not found' }, { status: 404 });
    const [branded] = await brandBikes([bike]);
    return NextResponse.json({ success: true, data: withSpecs(branded) });
  } catch (error) {
    logger.error({ error, bikeId: id }, 'Failed to load bike');
    return NextResponse.json({ error: 'Failed to load bike' }, { status: 500 });
  }
}
