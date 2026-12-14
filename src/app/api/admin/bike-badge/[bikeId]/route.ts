import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { placementSchema, saveBikeBadge } from '@/lib/bike-badge';
import prisma from '@/lib/prisma';

const bodySchema = z.object({ placement: placementSchema.optional(), off: z.boolean().optional() });

/** PUT /api/admin/bike-badge/:bikeId — this bike's own badge position (or { off: true }); {} goes back to the default. */
export const PUT = withRoles(['super_admin', 'operations_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const { bikeId } = (await ctx.params) as { bikeId?: string };
  if (!bikeId || !/^[A-Za-z0-9_-]{1,64}$/.test(bikeId)) return NextResponse.json({ error: 'Bike not found' }, { status: 404 });
  const bike = await prisma.bike.findUnique({ where: { id: bikeId }, select: { name: true } });
  if (!bike) return NextResponse.json({ error: 'Bike not found' }, { status: 404 });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Check the badge position.' }, { status: 400 });
  const value = parsed.data.off ? { off: true } : parsed.data.placement ? { placement: parsed.data.placement } : null;
  await saveBikeBadge(bikeId, value);
  await prisma.auditLog.create({
    data: { userId: ctx.user.sub, action: 'bike_badge_updated', resource: 'bike', resourceId: bikeId, details: `Photo badge for ${bike.name}: ${value?.off ? 'off' : value?.placement ? 'own position' : 'default position'}.` },
  }).catch(() => null);
  return NextResponse.json({ success: true });
});
