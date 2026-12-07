import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { CreditCheckError, customerView, latestCheck, startCreditCheck } from '@/lib/credit-check';
import prisma from '@/lib/prisma';
import { safeRecommendPlans } from '@/lib/plan-recommendation';
import { maxPlanChanges, readOffer } from '@/lib/plan-change';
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
  const loan = await prisma.loan.findUnique({ where: { id: loanId }, select: { userId: true, status: true, planOffer: true, planChanges: true } }).catch(() => null);
  if (!loan || loan.userId !== ctx.user.sub) return NextResponse.json({ error: 'Application not found.' }, { status: 404 });
  const [check, view] = await Promise.all([latestCheck(loanId), customerView(loanId)]);
  const open = loan.status === 'pending' || loan.status === 'under_review';
  const planChangesLeft = Math.max(0, (await maxPlanChanges()) - loan.planChanges);

  // Plans that fit, when Mono says they can't afford this one. The budget itself stays with staff.
  const rec = open && planChangesLeft > 0 && (view.affordability === 'needs_more_evidence' || view.affordability === 'exhausted')
    ? await safeRecommendPlans(loanId)
    : null;
  const offer = open ? readOffer(loan.planOffer) : null;
  return NextResponse.json({
    success: true,
    data: {
      status: customerStatus(check?.status),
      bankName: check?.bankName ?? null,
      accountLast4: check?.accountLast4 ?? null,
      ...view,
      planChangesLeft,
      suggestions: rec
        ? {
            sameBike: rec.sameBike.map(({ monthlyCost: _cost, ...p }) => p),
            otherBikes: rec.otherBikes,
          }
        : null,
      // A plan staff put together for them, waiting for them to accept.
      offer: offer
        ? {
            tenure: offer.tenure,
            installmentAmount: offer.installmentAmount,
            numberOfInstallments: offer.numberOfInstallments,
            totalRepayable: offer.totalRepayable,
            repaymentIntervalDays: offer.repaymentIntervalDays,
            note: offer.note,
          }
        : null,
    },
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
    // Mono blocks customers who are blacklisted on DandoEv's Mono account: say so instead of "try again".
    if (/blacklist/i.test(error.message ?? '')) {
      return NextResponse.json({ error: 'Bank linking is blocked for your account. Please contact DandoEV support so we can fix it.', code: 'mono_blacklisted' }, { status: 403 });
    }
    return NextResponse.json({ error: "We couldn't open bank linking. Please try again." }, { status: 502 });
  }
});
