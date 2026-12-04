import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { publicStatus } from '@/lib/bvn-verification';
import prisma from '@/lib/prisma';

/**
 * GET /api/kyc/bvn
 * The customer's BVN verification state, so screens can resume where they left off.
 */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const [user, latest] = await Promise.all([
    prisma.user.findUnique({ where: { id: ctx.user.sub }, select: { bvnVerified: true, bvnVerifiedAt: true } }),
    prisma.bvnVerification.findFirst({ where: { userId: ctx.user.sub }, orderBy: { createdAt: 'desc' } }),
  ]);

  return NextResponse.json({
    success: true,
    data: {
      bvnVerified: user?.bvnVerified ?? false,
      bvnVerifiedAt: user?.bvnVerifiedAt?.toISOString() ?? null,
      latest: latest ? publicStatus(latest) : null,
    },
  });
});
