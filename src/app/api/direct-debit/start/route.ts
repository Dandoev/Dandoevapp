import { NextRequest, NextResponse } from 'next/server';
import { DirectDebitError, hasApprovedOrReadyDirectDebit, startDirectDebit, verifyDirectDebitLink } from '@/lib/direct-debit';
import { checkRateLimit } from '@/lib/rate-limiter';
import logger from '@/lib/logger';

export const dynamic = 'force-dynamic';

const page = (req: NextRequest, query: string) => NextResponse.redirect(new URL(`/direct-debit?${query}`, req.nextUrl.origin), 302);

/**
 * GET /api/direct-debit/start?u=<userId>&t=<exp>.<sig>
 * The link texted to the rider: opens Mono's page to approve their direct debit. Signed, so no
 * sign-in is needed; it can only start that rider's own mandate for their own plan.
 */
export async function GET(req: NextRequest) {
  const userId = req.nextUrl.searchParams.get('u');
  if (!verifyDirectDebitLink(userId, req.nextUrl.searchParams.get('t'))) return page(req, 'expired=1');
  const limited = await checkRateLimit(`mandate-link:${userId}`, { maxRequests: 10, windowSeconds: 86_400 });
  if (!limited.allowed) return page(req, 'error=1');
  try {
    if (await hasApprovedOrReadyDirectDebit(userId!)) return page(req, 'done=1');
    const { url } = await startDirectDebit(userId!);
    if (!url) return page(req, 'error=1');
    return NextResponse.redirect(url, 302);
  } catch (err) {
    if (err instanceof DirectDebitError && err.status === 409) return page(req, 'done=1');
    logger.error({ error: (err as Error).message, userId }, 'Direct-debit link could not start a mandate');
    return page(req, 'error=1');
  }
}
