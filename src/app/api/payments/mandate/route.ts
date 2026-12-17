import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { getMonoSecretKey } from '@/lib/mono';
import { MonoDebitError } from '@/lib/mono-direct-debit';
import { mandateView, refreshMandate } from '@/lib/mandate-service';
import { DirectDebitError, LIVE_LOAN, startDirectDebit } from '@/lib/direct-debit';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

async function latest(userId: string) {
  return prisma.debitMandate.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' } });
}

/** GET /api/payments/mandate — the customer's direct-debit status. */
export const GET = withAuth(async (_req: NextRequest, ctx: ApiContext) => {
  const [enabled, row, loan] = await Promise.all([
    getMonoSecretKey('payments').then(Boolean),
    latest(ctx.user.sub),
    prisma.loan.findFirst({ where: { userId: ctx.user.sub, status: { in: [...LIVE_LOAN] } }, select: { id: true } }),
  ]);
  return NextResponse.json({ success: true, data: { enabled, hasLoan: !!loan, mandate: mandateView(row) } });
});

/**
 * POST /api/payments/mandate — start a direct debit for the customer's current plan.
 * Returns the Mono page where they choose their account and authorise it (₦50 transfer).
 */
export const POST = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const userId = ctx.user.sub;
  // { returnTo: 'app' }: Mono sends the customer back into the mobile app.
  const fromApp = (await req.json().catch(() => ({})))?.returnTo === 'app';
  const log = logger.child({ requestId: ctx.requestId, route: 'payments/mandate', userId });

  const limited = await checkRateLimit(`mandate:${userId}`, { maxRequests: 5, windowSeconds: 86_400 });
  if (!limited.allowed) return rateLimitResponse(limited);

  try {
    const data = await startDirectDebit(userId, { fromApp });
    return NextResponse.json({ success: true, data });
  } catch (err) {
    if (err instanceof DirectDebitError) return NextResponse.json({ error: err.message }, { status: err.status });
    log.error({ error: (err as Error).message }, 'Could not start Mono mandate');
    const status = err instanceof MonoDebitError && err.status === 503 ? 503 : 502;
    return NextResponse.json({ error: 'We could not start the direct debit. Please try again shortly.' }, { status });
  }
});

/** PATCH /api/payments/mandate — refresh the status from Mono (after the customer returns). */
export const PATCH = withAuth(async (_req: NextRequest, ctx: ApiContext) => {
  const row = await latest(ctx.user.sub);
  if (!row) return NextResponse.json({ success: true, data: { mandate: null } });
  const fresh = await refreshMandate(row).catch(() => row);
  return NextResponse.json({ success: true, data: { mandate: mandateView(fresh) } });
});
