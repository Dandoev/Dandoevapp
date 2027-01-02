import { NextRequest, NextResponse } from 'next/server';
import { withRoles, withValidation, getClientIp, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { LOOKUP_LABEL, LOOKUP_TYPES, type LookupType } from '@/lib/lookup-types';
import { LIST_LIMIT, listLookups, lookupSchema, runLookup, type LookupInput } from '@/lib/mono-lookups';
import { getMonoSecretKey } from '@/lib/mono';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/** GET /api/admin/lookups?type=&days=&source=&q= : past lookups, newest first (super admin). */
export const GET = withRoles(['super_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const p = req.nextUrl.searchParams;
  const type = p.get('type'), source = p.get('source'), days = Number(p.get('days'));
  try {
    const data = await listLookups({
      type: LOOKUP_TYPES.includes(type as LookupType) ? (type as LookupType) : undefined,
      source: source === 'staff' || source === 'customer' ? source : undefined,
      days: days > 0 && days <= 3650 ? days : undefined,
      q: p.get('q')?.slice(0, 100) || undefined,
    });
    return NextResponse.json({ success: true, data: { ...data, limit: LIST_LIMIT } });
  } catch (error) {
    logger.error({ error: (error as Error).message, requestId: ctx.requestId }, 'Listing lookups failed');
    return NextResponse.json({ error: 'Could not load the lookups.' }, { status: 500 });
  }
});

/** POST /api/admin/lookups : run one lookup with Mono (charged by Mono). Audited. */
export const POST = withRoles(
  ['super_admin'],
  withValidation(lookupSchema, async (req: NextRequest, ctx: ApiContext & { validatedBody: LookupInput }) => {
    if (!process.env.FIELD_ENCRYPTION_KEY) return NextResponse.json({ error: 'Set FIELD_ENCRYPTION_KEY on the server before running lookups.' }, { status: 503 });
    if (!(await getMonoSecretKey('lookup'))) return NextResponse.json({ error: 'Add the Mono Lookup secret key in Integrations first.' }, { status: 503 });
    const limit = await checkRateLimit(`admin-lookup:${ctx.user.sub}`, { maxRequests: 60, windowSeconds: 3600 });
    if (!limit.allowed) return rateLimitResponse(limit);

    const input = ctx.validatedBody;
    try {
      const me = await prisma.user.findUnique({ where: { id: ctx.user.sub }, select: { firstName: true, lastName: true } });
      const result = await runLookup(input, { id: ctx.user.sub, name: `${me?.firstName ?? ''} ${me?.lastName ?? ''}`.trim() || 'Staff' });
      await prisma.auditLog.create({
        data: {
          userId: ctx.user.sub, action: 'identity_lookup', resource: 'identity_lookup', resourceId: result.id, ipAddress: getClientIp(req), userAgent: req.headers.get('user-agent'),
          // Never the full number.
          details: `${LOOKUP_LABEL[input.type]} lookup with Mono${'number' in input ? `, number ending ${input.number.slice(-4)}` : ''}.${input.reason ? ` Reason: ${input.reason}` : ''}`,
        },
      }).catch((e) => logger.warn({ error: e.message }, 'Audit log failed'));
      return NextResponse.json({ success: true, data: result });
    } catch (error) {
      logger.error({ error: (error as Error).message, requestId: ctx.requestId }, 'Lookup could not be saved');
      return NextResponse.json({ error: 'Could not save the lookup. Check the list before trying again.' }, { status: 500 });
    }
  })
);
