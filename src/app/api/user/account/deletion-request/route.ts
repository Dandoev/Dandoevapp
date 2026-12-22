import { NextRequest, NextResponse } from 'next/server';
import { withAuth, getClientIp, type ApiContext } from '@/lib/api-handler';
import { cancelDeletion, deletionStatus, requestDeletion } from '@/lib/account-deletion-requests';
import logger from '@/lib/logger';

/**
 * GET /api/user/account/deletion-request
 * The user's most recent deletion request, plus anything that would stop approval.
 */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  try {
    return NextResponse.json({ success: true, data: await deletionStatus(ctx.user.sub) });
  } catch (e) {
    const error = e as Error;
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
    const r = await requestDeletion(userId, (body as { reason?: unknown })?.reason, 'app', { ip: getClientIp(req), userAgent: req.headers.get('user-agent') });
    if (!r) return NextResponse.json({ error: 'Account profile not found. Please try again.' }, { status: 404 });
    if (r.created) log.info({ deletionRequestId: r.request?.id }, 'Account deletion requested');
    return NextResponse.json(
      { success: true, message: r.message, data: { request: r.request, reviewDays: r.reviewDays } },
      { status: r.created ? 201 : 200 }
    );
  } catch (e) {
    const error = e as Error;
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
    if (!(await cancelDeletion(userId, 'app', { ip: getClientIp(req) }))) {
      return NextResponse.json({ error: 'You have no pending deletion request.' }, { status: 404 });
    }
    return NextResponse.json({ success: true, message: 'Your deletion request has been cancelled.' });
  } catch (e) {
    const error = e as Error;
    logger.error({ error: error.message, userId }, 'Failed to cancel deletion request');
    return NextResponse.json({ error: 'Failed to cancel your request. Please try again.' }, { status: 500 });
  }
});
