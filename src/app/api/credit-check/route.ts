import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { CreditCheckError, latestCheck, startCreditCheck } from '@/lib/credit-check';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const startSchema = z.object({ loanId: z.string().uuid() });

/** What the customer sees: progress only, never Mono's verdict. */
function customerStatus(status: string | undefined) {
  switch (status) {
    case 'completed': return 'done';
    case 'bank_linked':
    case 'processing': return 'checking';
    case 'link_started': return 'not_finished';
    case 'failed': return 'failed';
    default: return 'not_started';
  }
}

/** GET /api/credit-check?loanId=… — has the customer connected their bank for this application? */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const loanId = new URL(req.url).searchParams.get('loanId') ?? '';
  const loan = await prisma.loan.findUnique({ where: { id: loanId }, select: { userId: true } }).catch(() => null);
  if (!loan || loan.userId !== ctx.user.sub) return NextResponse.json({ error: 'Application not found.' }, { status: 404 });
  const check = await latestCheck(loanId);
  return NextResponse.json({
    success: true,
    data: { status: customerStatus(check?.status), bankName: check?.bankName ?? null, accountLast4: check?.accountLast4 ?? null },
  });
});

/** POST /api/credit-check { loanId } — returns Mono's page where the customer links their bank. */
export const POST = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const log = logger.child({ requestId: ctx.requestId, route: 'credit-check', userId: ctx.user.sub });
  const parsed = startSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Choose an application.' }, { status: 400 });

  const rl = await checkRateLimit(`credit-check:${ctx.user.sub}`, { maxRequests: 10, windowSeconds: 3600 });
  if (!rl.allowed) return rateLimitResponse(rl);

  try {
    const result = await startCreditCheck(ctx.user.sub, parsed.data.loanId);
    return NextResponse.json({ success: true, data: { status: customerStatus(result.status), monoUrl: result.monoUrl ?? null } });
  } catch (error: any) {
    if (error instanceof CreditCheckError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    log.error({ error: error.message }, 'Could not start credit check');
    return NextResponse.json({ error: "We couldn't open bank linking. Please try again." }, { status: 502 });
  }
});
