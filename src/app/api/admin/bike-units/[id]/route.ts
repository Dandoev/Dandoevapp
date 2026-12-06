import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, withValidation, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const updateSchema = z.object({
  status: z.enum(['in_stock', 'repossessed', 'retired']).optional(), // 'allocated' is set only by issuing a receipt
  motorNumber: z.string().trim().max(60).optional(),
  batterySerial: z.string().trim().max(60).optional(),
  color: z.string().trim().max(40).optional(),
  notes: z.string().trim().max(500).optional(),
});

/**
 * PATCH /api/admin/bike-units/[id]
 * Update a bike's details or mark it repossessed / retired / back in stock.
 * The chassis number can't change — it's what receipts refer to.
 */
export const PATCH = withRoles(
  ['super_admin', 'operations_admin'],
  withValidation(updateSchema, async (req: NextRequest, ctx: ApiContext & { validatedBody: z.infer<typeof updateSchema> }) => {
    const { id } = await ctx.params;
    const data = ctx.validatedBody;
    try {
      const unit = await prisma.bikeUnit.findUnique({ where: { id } });
      if (!unit) return NextResponse.json({ error: 'Bike not found' }, { status: 404 });
      if (data.status === 'in_stock' && unit.status === 'allocated') {
        return NextResponse.json({ error: 'Void the receipt or mark the bike repossessed before returning it to stock.' }, { status: 409 });
      }

      const updated = await prisma.bikeUnit.update({ where: { id }, data });
      await prisma.auditLog.create({
        data: {
          userId: ctx.user.sub,
          action: 'bike_unit_updated',
          resource: 'bike_unit',
          resourceId: id,
          details: `Chassis ${unit.chassisNumber}: ${Object.entries(data).map(([k, v]) => `${k}=${v}`).join(', ')}`,
        },
      });
      return NextResponse.json({ success: true, data: updated });
    } catch (error: any) {
      logger.error({ error: error.message }, 'Failed to update bike unit');
      return NextResponse.json({ error: 'Failed to update bike' }, { status: 500 });
    }
  })
);
