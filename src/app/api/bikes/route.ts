import { NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/**
 * GET /api/bikes — public catalogue for the mobile app.
 * Lists bikes customers can buy, with only the fields the shop needs.
 * The mobile app applies for a loan with these real bike IDs.
 */
export async function GET() {
  try {
    const bikes = await prisma.bike.findMany({
      where: { availability: { in: ['in_stock', 'pre_order'] } },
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
      },
    });
    return NextResponse.json({ success: true, data: bikes });
  } catch (error) {
    logger.error({ error }, 'Failed to list bikes');
    return NextResponse.json({ error: 'Failed to load bikes' }, { status: 500 });
  }
}
