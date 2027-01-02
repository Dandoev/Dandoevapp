import { NextRequest, NextResponse } from 'next/server';
import { withRoles, getClientIp, type ApiContext } from '@/lib/api-handler';
import { LookupStepError, lookupReport } from '@/lib/mono-lookups';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/** POST /api/admin/lookups/:id/report : the PDF Mono makes. POST, because Mono may charge for it. */
export const POST = withRoles(['super_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  try {
    const { file, fileName } = await lookupReport(id);
    await prisma.auditLog.create({
      data: { userId: ctx.user.sub, action: 'identity_lookup_report', resource: 'identity_lookup', resourceId: id, ipAddress: getClientIp(req), details: 'Downloaded the PDF report of a lookup.' },
    }).catch((e) => logger.warn({ error: e.message }, 'Audit log failed'));
    return new NextResponse(file, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${fileName}"`, 'Cache-Control': 'no-store' } });
  } catch (e) {
    if (e instanceof LookupStepError) return NextResponse.json({ error: e.message }, { status: e.status });
    logger.error({ error: (e as Error).message, requestId: ctx.requestId }, 'Lookup report failed');
    return NextResponse.json({ error: 'Mono did not answer. Try again in a minute.' }, { status: 502 });
  }
});
