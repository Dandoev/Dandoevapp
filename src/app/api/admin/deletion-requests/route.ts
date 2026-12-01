import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { checkDeletionEligibility } from '@/lib/account-deletion';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import type { DeletionRequestStatus } from '@prisma/client';

const DELETION_REVIEWER_ROLES = ['super_admin', 'compliance_officer', 'finance_admin'];

const STATUSES: DeletionRequestStatus[] = ['pending', 'completed', 'rejected', 'cancelled'];

/**
 * GET /api/admin/deletion-requests?status=pending
 * List account deletion requests. Pending requests include a live check of
 * whether the customer still owes money or is in default.
 */
export const GET = withRoles(DELETION_REVIEWER_ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const statusParam = new URL(req.url).searchParams.get('status') || 'pending';
  const status = STATUSES.includes(statusParam as DeletionRequestStatus)
    ? (statusParam as DeletionRequestStatus)
    : 'pending';

  try {
    const requests = await prisma.accountDeletionRequest.findMany({
      where: { status },
      orderBy: { requestedAt: 'asc' },
      take: 100,
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            customerStatus: true,
            createdAt: true,
          },
        },
      },
    });

    const data = await Promise.all(
      requests.map(async (r) => ({
        ...r,
        eligibility: r.status === 'pending' ? await checkDeletionEligibility(r.userId) : null,
      }))
    );

    return NextResponse.json({ success: true, data });
  } catch (error: any) {
    logger.error({ error: error.message, requestId: ctx.requestId }, 'Failed to list deletion requests');
    return NextResponse.json({ error: 'Failed to load deletion requests' }, { status: 500 });
  }
});
