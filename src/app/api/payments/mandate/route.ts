import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { MonoDebitError } from '@/lib/mono-direct-debit';
import { directDebitBanks, PaystackDebitError } from '@/lib/paystack-direct-debit';
import { mandateView, refreshOpenMandates } from '@/lib/mandate-service';
import {
  DirectDebitError, directDebitAvailable, directDebitProvider, isWorkingMandate, LIVE_LOAN, MAX_DEBIT_ACCOUNTS, pickMainMandate, startDirectDebit, userMandates,
} from '@/lib/direct-debit';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/**
 * What the app shows: `mandate` is the main one (older app versions read only this);
 * `accounts` every bank account with a direct debit working or being set up.
 */
async function view(userId: string) {
  const rows = await userMandates(userId);
  const working = rows.filter(isWorkingMandate);
  const settingUp = rows.filter((m) => mandateView(m)?.url);
  return {
    mandate: mandateView(pickMainMandate(rows)),
    accounts: [...working, ...settingUp].map(mandateView),
    canAddAccount: working.length > 0 && working.length < MAX_DEBIT_ACCOUNTS,
    maxAccounts: MAX_DEBIT_ACCOUNTS,
  };
}

/** GET /api/payments/mandate — the customer's direct debits. */
export const GET = withAuth(async (_req: NextRequest, ctx: ApiContext) => {
  const [enabled, data, loan, supportedBanks] = await Promise.all([
    directDebitAvailable(),
    view(ctx.user.sub),
    prisma.loan.findFirst({ where: { userId: ctx.user.sub, status: { in: [...LIVE_LOAN] } }, select: { id: true } }),
    // The banks that work, so riders know before they start (PalmPay and OPay, for example, don't).
    directDebitProvider().then((p) => (p === 'paystack' ? directDebitBanks() : null)),
  ]);
  return NextResponse.json({ success: true, data: { enabled, hasLoan: !!loan, supportedBanks, ...data } });
});

/**
 * POST /api/payments/mandate { returnTo?: 'app', addAccount?: true, purpose?: 'savings' }
 * Start a direct debit for the customer's current plan (or on another bank account).
 * purpose 'savings': for a savings plan paid from the bank, so no bike plan is needed.
 * Returns the provider's page where they choose their account and authorise it (small transfer).
 */
export const POST = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const userId = ctx.user.sub;
  const body = (await req.json().catch(() => ({}))) ?? {};
  // returnTo 'app': the provider sends the customer back into the mobile app.
  const fromApp = body.returnTo === 'app';
  const addAccount = body.addAccount === true;
  const forSavings = body.purpose === 'savings';
  const log = logger.child({ requestId: ctx.requestId, route: 'payments/mandate', userId });

  const limited = await checkRateLimit(`mandate:${userId}`, { maxRequests: 8, windowSeconds: 86_400 });
  if (!limited.allowed) return rateLimitResponse(limited);

  try {
    const data = await startDirectDebit(userId, { fromApp, addAccount, forSavings });
    return NextResponse.json({ success: true, data });
  } catch (err) {
    if (err instanceof DirectDebitError) return NextResponse.json({ error: err.message }, { status: err.status });
    log.error({ error: (err as Error).message }, 'Could not start a direct debit');
    const unavailable = (err instanceof MonoDebitError || err instanceof PaystackDebitError) && err.status === 503;
    return NextResponse.json({ error: 'We could not start the direct debit. Please try again shortly.' }, { status: unavailable ? 503 : 502 });
  }
});

/** PATCH /api/payments/mandate — refresh from the provider (after the customer returns). */
export const PATCH = withAuth(async (_req: NextRequest, ctx: ApiContext) => {
  await refreshOpenMandates(ctx.user.sub);
  return NextResponse.json({ success: true, data: await view(ctx.user.sub) });
});
