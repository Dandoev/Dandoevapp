import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { reviewedSignInIds } from '@/lib/sign-in-review';
import { describeDevice } from '@/lib/device-label';
import prisma from '@/lib/prisma';

/**
 * GET /api/user/sign-in-events
 * The customer's own recent sign-ins, with flagged ones they haven't answered
 * "Was this you?" for marked as needing review. The IP address is not returned.
 */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const userId = ctx.user.sub;
  // App versions that spelled the name "DandoEV" find "this device" by comparing this exact label.
  const oldApp = req.headers.get('user-agent')?.startsWith('DandoEV/') ?? false;
  const events = await prisma.signInEvent.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: 30,
    select: { id: true, channel: true, userAgent: true, city: true, region: true, country: true, flagged: true, flagReason: true, createdAt: true },
  });

  const reviewed = await reviewedSignInIds(userId, events.filter((e) => e.flagged).map((e) => e.id));

  return NextResponse.json({
    success: true,
    data: events.map((e) => ({
      id: e.id,
      channel: e.channel,
      device: oldApp ? describeDevice(e.userAgent, e.channel).replace('DandoEv app', 'DandoEV app') : describeDevice(e.userAgent, e.channel),
      city: e.city,
      region: e.region,
      country: e.country,
      flagged: e.flagged,
      flagReason: e.flagReason,
      review: reviewed.get(e.id) ?? (e.flagged ? 'needed' : null),
      createdAt: e.createdAt.toISOString(),
    })),
  });
});
