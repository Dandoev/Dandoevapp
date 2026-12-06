import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, withValidation, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import { ensureDefaultRiderPlatforms } from '@/lib/rider-platforms';
import logger from '@/lib/logger';

const PLATFORM_ROLES = ['super_admin', 'operations_admin'];

const platformSchema = z.object({
  name: z.string().min(2).max(60).trim(),
  logoUrl: z.string().url().max(500).optional().or(z.literal('')),
  active: z.boolean().default(true),
  requiresRiderId: z.boolean().default(false),
  riderIdLabel: z.string().max(40).trim().optional(),
  partnerCheckAvailable: z.boolean().default(false),
  instructions: z.string().max(1000).trim().optional(),
  sortOrder: z.number().int().min(0).max(999).default(0),
});

const slugify = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** GET /api/admin/rider-platforms — all platforms, including inactive, with verification counts. */
export const GET = withRoles([...PLATFORM_ROLES, 'compliance_officer'], async () => {
  await ensureDefaultRiderPlatforms();
  const platforms = await prisma.riderPlatform.findMany({
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    include: { _count: { select: { verifications: true } } },
  });
  const verified = await prisma.riderVerification.groupBy({
    by: ['platformId'],
    where: { status: 'verified', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    _count: { _all: true },
  });
  const verifiedBy = new Map(verified.map((v) => [v.platformId, v._count._all]));
  return NextResponse.json({
    success: true,
    data: platforms.map(({ _count, ...p }) => ({ ...p, totalVerifications: _count.verifications, verifiedRiders: verifiedBy.get(p.id) ?? 0 })),
  });
});

/** POST /api/admin/rider-platforms — add a platform riders can choose. */
export const POST = withRoles(
  PLATFORM_ROLES,
  withValidation(platformSchema, async (req: NextRequest, ctx: ApiContext & { validatedBody: z.infer<typeof platformSchema> }) => {
    const data = ctx.validatedBody;
    try {
      const platform = await prisma.riderPlatform.create({
        data: { ...data, logoUrl: data.logoUrl || null, slug: slugify(data.name) },
      });
      await prisma.auditLog.create({
        data: { userId: ctx.user.sub, action: 'rider_platform_created', resource: 'rider_platform', resourceId: platform.id, details: `Added rider platform ${platform.name}` },
      });
      return NextResponse.json({ success: true, data: platform }, { status: 201 });
    } catch (error: any) {
      if (error?.code === 'P2002') return NextResponse.json({ error: 'A platform with that name already exists.' }, { status: 409 });
      logger.error({ error: error.message }, 'Failed to create rider platform');
      return NextResponse.json({ error: 'Failed to add platform' }, { status: 500 });
    }
  })
);
