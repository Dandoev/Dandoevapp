import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const SECURITY_ROLES = ['super_admin', 'compliance_officer'];

/**
 * GET /api/admin/sign-in-events?flagged=true&userId=...
 * Recent sign-ins with approximate location. `flagged=true` shows only unusual ones.
 */
export const GET = withRoles(SECURITY_ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const params = new URL(req.url).searchParams;
  const flaggedOnly = params.get('flagged') === 'true';
  const userId = params.get('userId') || undefined;

  try {
    const events = await prisma.signInEvent.findMany({
      where: { ...(flaggedOnly ? { flagged: true } : {}), ...(userId ? { userId } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { user: { select: { id: true, firstName: true, lastName: true, email: true } } },
    });

    return NextResponse.json({ success: true, data: events });
  } catch (error: any) {
    logger.error({ error: error.message, requestId: ctx.requestId }, 'Failed to load sign-in events');
    return NextResponse.json({ error: 'Failed to load sign-in activity' }, { status: 500 });
  }
});
