import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, withValidation, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import type { BikeUnitStatus, Prisma } from '@prisma/client';

const ROLES = ['super_admin', 'operations_admin', 'finance_admin'];
const STATUSES: BikeUnitStatus[] = ['in_stock', 'allocated', 'repossessed', 'retired'];

/**
 * GET /api/admin/bike-units?q=&bikeId=&status=
 * Individual bikes by chassis number. `q` matches chassis, motor or battery serial, or bike name.
 */
export const GET = withRoles(ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const p = new URL(req.url).searchParams;
  const q = (p.get('q') || '').trim();
  const bikeId = p.get('bikeId') || undefined;
  const status = STATUSES.includes(p.get('status') as BikeUnitStatus) ? (p.get('status') as BikeUnitStatus) : undefined;

  const where: Prisma.BikeUnitWhereInput = {
    ...(bikeId ? { bikeId } : {}),
    ...(status ? { status } : {}),
    ...(q
      ? {
          OR: [
            { chassisNumber: { contains: q, mode: 'insensitive' } },
            { motorNumber: { contains: q, mode: 'insensitive' } },
            { batterySerial: { contains: q, mode: 'insensitive' } },
            { bike: { name: { contains: q, mode: 'insensitive' } } },
          ],
        }
      : {}),
  };

  try {
    const units = await prisma.bikeUnit.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        bike: { select: { id: true, name: true, brand: true } },
        receipts: {
          where: { status: 'issued' },
          orderBy: { issuedAt: 'desc' },
          take: 1,
          select: { number: true, type: true, user: { select: { firstName: true, lastName: true } } },
        },
      },
    });
    return NextResponse.json({ success: true, data: units });
  } catch (error: any) {
    logger.error({ error: error.message, requestId: ctx.requestId }, 'Failed to list bike units');
    return NextResponse.json({ error: 'Failed to load bikes' }, { status: 500 });
  }
});

const createSchema = z.object({
  bikeId: z.string().trim().min(1).max(100),
  chassisNumber: z.string().trim().min(3).max(60).transform((s) => s.toUpperCase()),
  motorNumber: z.string().trim().max(60).optional(),
  batterySerial: z.string().trim().max(60).optional(),
  color: z.string().trim().max(40).optional(),
  notes: z.string().trim().max(500).optional(),
});

/** POST /api/admin/bike-units — add a physical bike to inventory. */
export const POST = withRoles(
  ROLES,
  withValidation(createSchema, async (req: NextRequest, ctx: ApiContext & { validatedBody: z.infer<typeof createSchema> }) => {
    const data = ctx.validatedBody;
    try {
      const bike = await prisma.bike.findUnique({ where: { id: data.bikeId }, select: { name: true } });
      if (!bike) return NextResponse.json({ error: 'Bike model not found' }, { status: 404 });

      const unit = await prisma.bikeUnit.create({
        data: {
          bikeId: data.bikeId,
          chassisNumber: data.chassisNumber,
          motorNumber: data.motorNumber || null,
          batterySerial: data.batterySerial || null,
          color: data.color || null,
          notes: data.notes || null,
          createdBy: ctx.user.sub,
        },
      });
      await prisma.auditLog.create({
        data: {
          userId: ctx.user.sub,
          action: 'bike_unit_added',
          resource: 'bike_unit',
          resourceId: unit.id,
          details: `Added ${bike.name}, chassis ${unit.chassisNumber}.`,
        },
      });
      return NextResponse.json({ success: true, data: unit }, { status: 201 });
    } catch (error: any) {
      if (error?.code === 'P2002') return NextResponse.json({ error: 'A bike with that chassis number already exists.' }, { status: 409 });
      logger.error({ error: error.message }, 'Failed to add bike unit');
      return NextResponse.json({ error: 'Failed to add bike' }, { status: 500 });
    }
  })
);
