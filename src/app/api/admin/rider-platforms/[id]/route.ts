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

/**
 * DELETE /api/admin/rider-platforms/[id]
 * Removes a platform nobody has used. One that riders' verifications point to can't be removed
 * (that history would be lost): switch it off instead, which hides it from new applicants.
 */
export const DELETE = withRoles(['super_admin', 'operations_admin'], async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const platform = await prisma.riderPlatform.findUnique({ where: { id }, select: { name: true, _count: { select: { verifications: true } } } });
  if (!platform) return NextResponse.json({ error: 'Platform not found' }, { status: 404 });
  const used = platform._count.verifications;
  if (used > 0) {
    return NextResponse.json(
      { error: `${platform.name} can't be deleted: ${used} rider verification${used === 1 ? ' uses' : 's use'} it, and their history would be lost. Switch it off instead: it's then hidden from new applicants.`, code: 'PLATFORM_IN_USE' },
      { status: 409 }
    );
  }
  try {
    await prisma.riderPlatform.delete({ where: { id } });
    await prisma.auditLog.create({
      data: { userId: ctx.user.sub, action: 'rider_platform_deleted', resource: 'rider_platform', resourceId: id, details: `Deleted ${platform.name}.` },
    }).catch(() => null);
    return NextResponse.json({ success: true });
  } catch (error: any) {
    if (error?.code === 'P2003') return NextResponse.json({ error: `${platform.name} is in use, so it can't be deleted. Switch it off instead.` }, { status: 409 });
    logger.error({ error: error.message }, 'Failed to delete rider platform');
    return NextResponse.json({ error: 'Failed to delete platform' }, { status: 500 });
  }
});
