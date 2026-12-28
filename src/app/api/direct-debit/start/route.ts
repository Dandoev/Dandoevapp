import { NextRequest, NextResponse } from 'next/server';
import { debitBankOptions, DirectDebitError, hasApprovedOrReadyDirectDebit, startDirectDebit, verifyDirectDebitLink } from '@/lib/direct-debit';
import { checkRateLimit } from '@/lib/rate-limiter';
import logger from '@/lib/logger';

export const dynamic = 'force-dynamic';

// The public site address (behind nginx, req.nextUrl.origin is the internal localhost:3000).
const page = (req: NextRequest, query: string) => {
  const base = (process.env.NEXT_PUBLIC_APP_URL || req.nextUrl.origin).replace(/\/+$/, '');
  return NextResponse.redirect(`${base}/direct-debit?${query}`, 302);
};

/**
 * GET /api/direct-debit/start?u=<userId>&t=<sent at>.<sig>[&bank=<id>]
 * The link texted to the rider. First our page asks which bank they use, then it comes back here
 * with `bank` and the right provider's page opens to approve the direct debit. Signed, so no
 * sign-in is needed, and it does not expire; it can only start that rider's own mandate for their own plan.
 */
export async function GET(req: NextRequest) {
  const userId = req.nextUrl.searchParams.get('u');
  const token = req.nextUrl.searchParams.get('t');
  const bank = req.nextUrl.searchParams.get('bank');
  if (!verifyDirectDebitLink(userId, token)) return page(req, 'expired=1');
  const limited = await checkRateLimit(`mandate-link:${userId}`, { maxRequests: 20, windowSeconds: 86_400 });
  if (!limited.allowed) return page(req, 'error=limit');
  try {
    if (await hasApprovedOrReadyDirectDebit(userId!)) return page(req, 'done=1');
    if (!bank && (await debitBankOptions())) return page(req, new URLSearchParams({ choose: '1', u: userId!, t: token! }).toString());
    const { url } = await startDirectDebit(userId!, { bank });
    if (!url) return page(req, 'error=1');
    return NextResponse.redirect(url, 302);
  } catch (err) {
    if (err instanceof DirectDebitError && err.status === 409) return page(req, 'done=1');
    if (err instanceof DirectDebitError && err.status === 400) return page(req, 'error=bank');
    if (err instanceof DirectDebitError && err.status === 412) {
      logger.warn({ userId }, 'Direct-debit link opened by a customer with no current plan');
      return page(req, 'error=plan');
    }
    logger.error({ error: (err as Error).message, userId }, 'Direct-debit link could not start a mandate');
    return page(req, 'error=1');
  }
}
