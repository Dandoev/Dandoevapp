import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { getMonoSecretKey } from '@/lib/mono';
import { decryptField } from '@/lib/field-encryption';
import { initiateMandate, monoReference, MonoDebitError } from '@/lib/mono-direct-debit';
import { mandateView, refreshMandate } from '@/lib/mandate-service';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const LIVE_LOAN = ['pending', 'under_review', 'approved', 'active'] as const;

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

  const existing = await latest(userId);
  if (existing && ['approved', 'ready'].includes(existing.status) && existing.endDate > new Date()) {
    return NextResponse.json({ error: 'Direct debit is already set up on your account.' }, { status: 409 });
  }
  const view = mandateView(existing);
  if (view?.url) return NextResponse.json({ success: true, data: { url: view.url, mandate: view } });

  const loan = await prisma.loan.findFirst({
    where: { userId, status: { in: [...LIVE_LOAN] } },
    orderBy: { createdAt: 'desc' },
    include: { repayments: { orderBy: { dueDate: 'desc' }, take: 1, select: { dueDate: true } } },
  });
  if (!loan) return NextResponse.json({ error: 'You need a plan before setting up direct debit.' }, { status: 412 });

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return NextResponse.json({ error: 'Account not found' }, { status: 404 });

  // Limit: what is left to pay plus room for late fees. Runs until a month after the last payment.
  const paid = await prisma.repayment.aggregate({ where: { loanId: loan.id }, _sum: { amountPaid: true } });
  const remaining = Number(loan.totalRepayable ?? loan.loanAmount) - Number(paid._sum.amountPaid ?? 0);
  const amountLimit = Math.max(Math.ceil(remaining * 1.1), 1000);
  const startDate = new Date();
  const lastDue = loan.repayments[0]?.dueDate ?? new Date(Date.now() + loan.tenure * 31 * 86_400_000);
  const endDate = new Date(lastDue.getTime() + 30 * 86_400_000);

  const row = await prisma.debitMandate.create({
    data: { userId, loanId: loan.id, reference: monoReference('DDM', crypto.randomUUID()), amountLimit, startDate, endDate },
  });

  let bvn: string | null = null;
  try { bvn = user.bvn ? decryptField(user.bvn) : null; } catch { bvn = null; }

  try {
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
    const { monoUrl, mandateId, mandateType } = await initiateMandate({
      reference: row.reference,
      amountLimitNaira: amountLimit,
      startDate,
      endDate,
      description: `DandoEV plan repayments`,
      redirectUrl: fromApp ? `${appUrl}/app-return?to=direct-debit-done` : `${appUrl}/direct-debit?done=1`,
      customer: { name: `${user.firstName} ${user.lastName}`.trim(), email: user.email, phone: user.phone, address: user.address, bvn },
    });
    const saved = await prisma.debitMandate.update({ where: { id: row.id }, data: { monoUrl, monoMandateId: mandateId } });
    // Which kind Mono accepted: Sweep (also covers the customer's other BVN-linked accounts) or,
    // if Mono refused Sweep, one account only. Staff see it in the audit log.
    await prisma.auditLog.create({
      data: {
        userId, action: 'mandate_started', resource: 'loan', resourceId: loan.id,
        details: mandateType === 'sweep'
          ? 'Direct debit started as Mono Sweep: it covers this customer’s other BVN-linked bank accounts too.'
          : 'Direct debit started on one account only (Mono did not accept Sweep, or Admin → Integrations is set to emandate).',
      },
    }).catch(() => null);
    log.info({ mandateId: row.id, mandateType }, 'Direct debit started');
    return NextResponse.json({ success: true, data: { url: monoUrl, mandate: mandateView(saved) } });
  } catch (err) {
    await prisma.debitMandate.update({ where: { id: row.id }, data: { status: 'failed', message: String((err as Error).message).slice(0, 300) } });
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
