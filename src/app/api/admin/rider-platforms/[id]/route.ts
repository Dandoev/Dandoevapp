import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, withValidation, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const updateSchema = z.object({
  name: z.string().min(2).max(60).trim().optional(),
  logoUrl: z.string().url().max(500).optional().or(z.literal('')),
  active: z.boolean().optional(),
  requiresRiderId: z.boolean().optional(),
  riderIdLabel: z.string().max(40).trim().optional(),
  partnerCheckAvailable: z.boolean().optional(),
  instructions: z.string().max(1000).trim().optional(),
  sortOrder: z.number().int().min(0).max(999).optional(),
});

/**
 * PATCH /api/admin/rider-platforms/[id]
 * Edit a platform or switch it off. Platforms are never deleted, so past verifications keep their history.
 */
export const PATCH = withRoles(
  ['super_admin', 'operations_admin'],
  withValidation(updateSchema, async (req: NextRequest, ctx: ApiContext & { validatedBody: z.infer<typeof updateSchema> }) => {
    const { id } = await ctx.params;
    const data = ctx.validatedBody;
    try {
      const platform = await prisma.riderPlatform.update({
        where: { id },
        data: { ...data, ...(data.logoUrl !== undefined ? { logoUrl: data.logoUrl || null } : {}) },
      });
      await prisma.auditLog.create({
        data: { userId: ctx.user.sub, action: 'rider_platform_updated', resource: 'rider_platform', resourceId: id, details: `Updated ${platform.name}: ${Object.keys(data).join(', ')}` },
      });
      return NextResponse.json({ success: true, data: platform });
    } catch (error: any) {
      if (error?.code === 'P2025') return NextResponse.json({ error: 'Platform not found' }, { status: 404 });
      if (error?.code === 'P2002') return NextResponse.json({ error: 'A platform with that name already exists.' }, { status: 409 });
      logger.error({ error: error.message }, 'Failed to update rider platform');
      return NextResponse.json({ error: 'Failed to update platform' }, { status: 500 });
    }
  })
);
