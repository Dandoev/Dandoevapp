import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { reviewedSignInIds } from '@/lib/sign-in-review';
import prisma from '@/lib/prisma';

/**
 * GET /api/user/sign-in-events
 * The customer's own recent sign-ins, with flagged ones they haven't answered
 * "Was this you?" for marked as needing review. The IP address is not returned.
 */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const userId = ctx.user.sub;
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
      device: describeDevice(e.userAgent, e.channel),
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

/** A short human label from a user-agent string, e.g. "Chrome on Windows" or "Android · DandoEV app". */
function describeDevice(ua: string | null, channel: string): string {
  if (!ua) return channel === 'mobile' ? 'DandoEV app' : 'Web browser';
  const app = /^DandoEV\/[^ ]+ \(([^;)]+)(?:;\s*([^)]+))?\)/.exec(ua);
  if (app) return `${app[2]?.trim() || app[1].trim()} · DandoEV app`;
  if (channel === 'mobile') return /iPhone|iOS|CFNetwork|Darwin/i.test(ua) ? 'iPhone · DandoEV app' : 'Android · DandoEV app';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : null;
  return os ? `${browser} on ${os}` : browser;
}
