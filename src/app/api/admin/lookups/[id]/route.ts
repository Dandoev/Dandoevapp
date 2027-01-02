import { NextRequest, NextResponse } from 'next/server';
import { withRoles, getClientIp, type ApiContext } from '@/lib/api-handler';
import { getLookup } from '@/lib/mono-lookups';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/** GET /api/admin/lookups/:id : one lookup in full. Opening a past one is audited (?fresh=1: the one just run). */
export const GET = withRoles(['super_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  try {
    const data = await getLookup(id);
    if (!data) return NextResponse.json({ error: 'Lookup not found.' }, { status: 404 });
    if (req.nextUrl.searchParams.get('fresh') !== '1') {
      await prisma.auditLog.create({
        data: { userId: ctx.user.sub, action: 'identity_lookup_viewed', resource: 'identity_lookup', resourceId: id, ipAddress: getClientIp(req), details: 'Opened a past lookup.' },
      }).catch((e) => logger.warn({ error: e.message }, 'Audit log failed'));
    }
    return NextResponse.json({ success: true, data });
  } catch (error) {
    logger.error({ error: (error as Error).message, requestId: ctx.requestId }, 'Opening a lookup failed');
    return NextResponse.json({ error: 'Could not open this lookup.' }, { status: 500 });
  }
});
