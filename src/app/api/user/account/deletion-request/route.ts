import { NextRequest, NextResponse } from 'next/server';
import { withAuth, getClientIp, type ApiContext } from '@/lib/api-handler';
import { checkDeletionEligibility, DELETION_REVIEW_DAYS } from '@/lib/account-deletion';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

function serialize(request: {
  id: string;
  status: string;
  rejectionReason: string | null;
  requestedAt: Date;
  reviewedAt: Date | null;
  completedAt: Date | null;
} | null) {
  if (!request) return null;
  return {
    id: request.id,
    status: request.status,
    rejectionReason: request.rejectionReason,
    requestedAt: request.requestedAt.toISOString(),
    reviewedAt: request.reviewedAt?.toISOString() ?? null,
    completedAt: request.completedAt?.toISOString() ?? null,
  };
}

/**
 * GET /api/user/account/deletion-request
 * The user's most recent deletion request, plus anything that would stop approval.
 */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  try {
    const [latest, eligibility] = await Promise.all([
      prisma.accountDeletionRequest.findFirst({
        where: { userId: ctx.user.sub },
        orderBy: { requestedAt: 'desc' },
      }),
      checkDeletionEligibility(ctx.user.sub),
    ]);

    return NextResponse.json({
      success: true,
      data: {
        request: serialize(latest),
        reviewDays: DELETION_REVIEW_DAYS,
        blockers: eligibility.blockers.map((b) => b.code),
      },
    });
  } catch (error: any) {
    logger.error({ error: error.message, userId: ctx.user.sub }, 'Failed to load deletion request');
    return NextResponse.json({ error: 'Failed to load your deletion request.' }, { status: 500 });
  }
});

/**
 * POST /api/user/account/deletion-request
 * Submit a request to delete the account. An admin reviews it before anything is deleted.
 * Body (optional): { reason?: string }
 */
export const POST = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const userId = ctx.user.sub;
  const log = logger.child({ requestId: ctx.requestId, route: 'user/account/deletion-request', userId });

  try {
    const body = await req.json().catch(() => ({}));
    const reason = typeof body?.reason === 'string' ? body.reason.trim().slice(0, 1000) || null : null;

    // One open request at a time — return the existing one if present.
    const existing = await prisma.accountDeletionRequest.findFirst({
      where: { userId, status: 'pending' },
    });
    if (existing) {
      return NextResponse.json({
        success: true,
        message: 'Your deletion request is already under review.',
        data: { request: serialize(existing), reviewDays: DELETION_REVIEW_DAYS },
      });
    }

    const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) {
      return NextResponse.json({ error: 'Account profile not found. Please try again.' }, { status: 404 });
    }

    const request = await prisma.accountDeletionRequest.create({
      data: { userId, reason },
    });

    await prisma.auditLog.create({
      data: {
        userId,
        action: 'account_deletion_requested',
        resource: 'account_deletion_request',
        resourceId: request.id,
        details: 'User requested account deletion; awaiting admin review.',
        ipAddress: getClientIp(req),
        userAgent: req.headers.get('user-agent'),
      },
    });

    log.info({ deletionRequestId: request.id }, 'Account deletion requested');

    return NextResponse.json(
      {
        success: true,
        message: `Your request has been submitted. Our team will review it within ${DELETION_REVIEW_DAYS} days.`,
        data: { request: serialize(request), reviewDays: DELETION_REVIEW_DAYS },
      },
      { status: 201 }
    );
  } catch (error: any) {
    log.error({ error: error.message }, 'Failed to create deletion request');
    return NextResponse.json({ error: 'Failed to submit your request. Please try again.' }, { status: 500 });
  }
});

/**
 * DELETE /api/user/account/deletion-request
 * Withdraw a pending deletion request (the account is kept).
 */
export const DELETE = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const userId = ctx.user.sub;

  try {
    const { count } = await prisma.accountDeletionRequest.updateMany({
      where: { userId, status: 'pending' },
      data: { status: 'cancelled', reviewedAt: new Date() },
    });

    if (count === 0) {
      return NextResponse.json({ error: 'You have no pending deletion request.' }, { status: 404 });
    }

    await prisma.auditLog.create({
      data: {
        userId,
        action: 'account_deletion_cancelled',
        resource: 'account_deletion_request',
        details: 'User withdrew their account deletion request.',
        ipAddress: getClientIp(req),
      },
    });

    return NextResponse.json({ success: true, message: 'Your deletion request has been cancelled.' });
  } catch (error: any) {
    logger.error({ error: error.message, userId }, 'Failed to cancel deletion request');
    return NextResponse.json({ error: 'Failed to cancel your request. Please try again.' }, { status: 500 });
  }
});
