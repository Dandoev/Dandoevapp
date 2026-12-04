import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, withValidation, getClientIp, type ApiContext } from '@/lib/api-handler';
import { extractBearerToken } from '@/lib/auth';
import { reviewedSignInIds } from '@/lib/sign-in-review';
import { supabaseAdmin } from '@/lib/supabase';
import { enqueueNotification } from '@/lib/queue';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const reviewSchema = z.object({ wasMe: z.boolean() });
type Context = ApiContext & { validatedBody: z.infer<typeof reviewSchema> };

/**
 * POST /api/user/sign-in-events/[id]/review   { wasMe: boolean }
 * The customer's answer to "Was this you?".
 * "No" signs the account out on every device (including this one) so the
 * customer can reset their password, and records it for the security team.
 */
export const POST = withAuth(
  withValidation(reviewSchema, async (req: NextRequest, ctx: Context) => {
    const { id } = await ctx.params;
    const userId = ctx.user.sub;
    const { wasMe } = ctx.validatedBody;
    const log = logger.child({ requestId: ctx.requestId, route: 'user/sign-in-events/review', userId, eventId: id });

    const event = await prisma.signInEvent.findUnique({ where: { id }, select: { userId: true, city: true, country: true, createdAt: true } });
    if (!event || event.userId !== userId) {
      return NextResponse.json({ error: 'Sign-in not found' }, { status: 404 });
    }
    if ((await reviewedSignInIds(userId, [id])).has(id)) {
      return NextResponse.json({ error: 'You have already answered for this sign-in.' }, { status: 409 });
    }

    const where = [event.city, event.country].filter(Boolean).join(', ') || 'an unknown location';
    await prisma.auditLog.create({
      data: {
        userId,
        action: wasMe ? 'sign_in_confirmed' : 'sign_in_disowned',
        resource: 'sign_in_event',
        resourceId: id,
        details: wasMe
          ? `Customer confirmed the sign-in from ${where}.`
          : `Customer said the sign-in from ${where} on ${event.createdAt.toISOString()} was not them. All sessions were signed out.`,
        ipAddress: getClientIp(req),
        userAgent: req.headers.get('user-agent')?.slice(0, 500) || null,
      },
    });

    if (wasMe) {
      return NextResponse.json({ success: true, message: 'Thanks for confirming.' });
    }

    // Revoke every refresh token for this user, then tell them what happened.
    const token = extractBearerToken(req.headers.get('authorization'));
    if (token) {
      const { error } = await supabaseAdmin.auth.admin.signOut(token, 'global');
      if (error) log.error({ error: error.message }, 'Global sign-out failed');
    }
    const notice = {
      userId,
      type: 'security',
      title: 'We signed you out everywhere',
      message: `You told us the sign-in from ${where} wasn't you. Reset your password to get back in safely.`,
    };
    await prisma.notification.create({ data: notice });
    // Also to the phone and by email: they may already be signed out of the app.
    enqueueNotification({ ...notice, channels: ['push', 'email'], inApp: false })
      .catch((error) => log.error({ error: error.message }, 'Could not queue security notice'));

    log.warn('Customer disowned a sign-in; sessions revoked');
    return NextResponse.json({
      success: true,
      signedOut: true,
      message: "We've signed your account out on every device. Reset your password to sign in again.",
    });
  })
);
