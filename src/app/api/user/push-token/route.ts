import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { enqueueNotification } from '@/lib/queue';

/** Only greet by push within a week of signing up; after that it would be odd. */
const WELCOME_PUSH_WINDOW_MS = 7 * 24 * 60 * 60_000;

async function handler(req: NextRequest, ctx: ApiContext) {
  const log = logger.child({ route: 'user/push-token', userId: ctx.user.sub });

  try {
    const { token, platform } = await req.json();

    if (!token) {
      return NextResponse.json({ error: 'Token is required' }, { status: 400 });
    }

    const before = await prisma.user.findUnique({ where: { id: ctx.user.sub }, select: { pushToken: true } });

    // A phone belongs to whoever is signed in on it now: no other account may keep this token,
    // or that account's notifications (approvals, pickup times…) would show on this phone.
    await prisma.user.updateMany({ where: { pushToken: token, id: { not: ctx.user.sub } }, data: { pushToken: null, pushPlatform: null } });

    await prisma.user.update({
      where: { id: ctx.user.sub },
      data: {
        pushToken: token,
        pushPlatform: platform || 'expo',
      },
    });

    // First phone for a new customer: send their welcome as a push too.
    // (At sign-up there was no phone to send it to, so it was only in Activity.)
    if (!before?.pushToken) {
      const welcome = await prisma.notification.findFirst({
        where: { userId: ctx.user.sub, type: 'welcome', isRead: false, createdAt: { gte: new Date(Date.now() - WELCOME_PUSH_WINDOW_MS) } },
        select: { type: true, title: true, message: true },
      });
      if (welcome) {
        enqueueNotification({ userId: ctx.user.sub, ...welcome, channels: ['push'], inApp: false })
          .catch((error) => log.warn({ error: error.message }, 'Could not queue welcome push'));
      }
    }

    log.info({ token }, 'Push token updated successfully');
    return NextResponse.json({ success: true });
  } catch (error: any) {
    log.error({ error: error.message }, 'Failed to update push token');
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export const POST = withAuth(handler);
