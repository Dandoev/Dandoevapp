import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import type { BvnVerificationStatus } from '@prisma/client';

const REVIEWER_ROLES = ['super_admin', 'compliance_officer'];
const STATUSES: BvnVerificationStatus[] = ['initiated', 'otp_sent', 'verified', 'review', 'failed', 'expired'];

/**
 * GET /api/admin/bvn-verifications?status=review
 * BVN checks that need a person: details didn't match the profile, or the BVN is watch-listed.
 */
export const GET = withRoles(REVIEWER_ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const param = new URL(req.url).searchParams.get('status') || 'review';
  const status = STATUSES.includes(param as BvnVerificationStatus) ? (param as BvnVerificationStatus) : 'review';

  try {
    const items = await prisma.bvnVerification.findMany({
      where: { status },
      orderBy: { completedAt: 'desc' },
      take: 100,
      select: {
        id: true,
        status: true,
        bvnLast4: true,
        bvnFullName: true,
        bvnDob: true,
        nameMatched: true,
        dobMatched: true,
        ninMatched: true,
        watchListed: true,
        failureReason: true,
        completedAt: true,
        user: { select: { id: true, firstName: true, lastName: true, email: true, dateOfBirth: true } },
      },
    });
    return NextResponse.json({ success: true, data: items });
  } catch (error: any) {
    logger.error({ error: error.message, requestId: ctx.requestId }, 'Failed to list BVN verifications');
    return NextResponse.json({ error: 'Failed to load BVN verifications' }, { status: 500 });
  }
});
