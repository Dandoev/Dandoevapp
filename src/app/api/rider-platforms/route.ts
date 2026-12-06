import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import { ensureDefaultRiderPlatforms } from '@/lib/rider-platforms';

/**
 * GET /api/rider-platforms
 * Platforms a rider can choose from ("I ride for …"). Managed by admins.
 */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  await ensureDefaultRiderPlatforms();
  const platforms = await prisma.riderPlatform.findMany({
    where: { active: true },
    orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
    select: { id: true, name: true, slug: true, logoUrl: true, requiresRiderId: true, riderIdLabel: true, instructions: true },
  });
  return NextResponse.json({ success: true, data: platforms });
});
