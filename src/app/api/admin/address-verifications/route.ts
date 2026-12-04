import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/**
 * GET /api/admin/address-verifications?view=review|pending|all
 *   review  — finished address checks that need a person (partial match, not verified, expired)
 *   pending — links the customer has not finished yet
 */
export const GET = withRoles(['super_admin', 'compliance_officer', 'operations_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const view = new URL(req.url).searchParams.get('view') || 'review';

  const where =
    view === 'pending'
      ? { status: 'requested' as const }
      : view === 'all'
        ? {}
        : {
            reviewOutcome: null,
            OR: [
              { status: 'verified' as const, isFlagged: true },
              { status: 'not_verified' as const },
            ],
          };

  try {
    const items = await prisma.addressVerification.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { user: { select: { firstName: true, lastName: true, email: true, phone: true } } },
    });
    return NextResponse.json({ success: true, data: items });
  } catch (error: any) {
    logger.error({ error: error.message, requestId: ctx.requestId }, 'Failed to list address verifications');
    return NextResponse.json({ error: 'Failed to load address verifications' }, { status: 500 });
  }
});
