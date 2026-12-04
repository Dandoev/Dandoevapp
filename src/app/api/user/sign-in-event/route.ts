import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { recordSignIn } from '@/lib/sign-in-security';
import prisma from '@/lib/prisma';

/**
 * POST /api/user/sign-in-event
 * Called by the mobile app right after a successful sign-in (the app signs in
 * with Supabase directly, so the server doesn't otherwise see it).
 */
export const POST = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  // Ignore repeats within a minute (e.g. app retries).
  const recent = await prisma.signInEvent.findFirst({
    where: { userId: ctx.user.sub, createdAt: { gt: new Date(Date.now() - 60_000) } },
    select: { id: true },
  });

  if (!recent) {
    await prisma.user.updateMany({ where: { id: ctx.user.sub }, data: { lastLoginAt: new Date() } });
    await recordSignIn(req, ctx.user.sub, 'mobile');
  }

  return NextResponse.json({ success: true });
});
