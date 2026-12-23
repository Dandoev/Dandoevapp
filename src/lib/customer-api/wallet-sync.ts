// Shared handler: used by /api/wallet/sync/route.ts (main app, Supabase session)
// and by the rider API (/api/rider/…, rider session) with the same rules.
import { NextRequest, NextResponse } from 'next/server';
import { type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { getSetting } from '@/lib/integration-settings';
import { settleSuccessfulCharge } from '@/lib/payment-settlement';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const PAYSTACK = 'https://api.paystack.co';
const LOOKBACK_DAYS = 30;

async function paystack<T>(path: string): Promise<T> {
  const res = await fetch(`${PAYSTACK}${path}`, {
    headers: { Authorization: `Bearer ${(await getSetting('PAYSTACK_SECRET_KEY')) ?? ''}` },
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json()) as { status: boolean; message: string; data: T };
  if (!body.status) throw new Error(body.message);
  return body.data;
}

/**
 * POST /api/wallet/sync
 * Safety net for wallet top-ups: asks Paystack for this customer's successful payments
 * (card top-ups and bank transfers into their own account) in the last 30 days and
 * credits any we haven't recorded, e.g. if a webhook was missed. Settlement is
 * idempotent, so a payment is never credited twice. Called when the wallet opens.
 */
export const walletSyncPost = (async (_req: NextRequest, ctx: ApiContext) => {
  const userId = ctx.user.sub;
  const log = logger.child({ route: 'wallet/sync', userId });
  const limited = await checkRateLimit(`wallet-sync:${userId}`, { maxRequests: 20, windowSeconds: 3600 });
  if (!limited.allowed) return rateLimitResponse(limited);

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, paystackCustomerCode: true } });
  if (!user?.paystackCustomerCode) {
    // No Paystack customer yet: nothing can have been paid into a dedicated account.
    return NextResponse.json({ success: true, data: { credited: 0 } });
  }

  try {
    const customer = await paystack<{ id: number; email: string }>(`/customer/${encodeURIComponent(user.paystackCustomerCode)}`);
    const from = new Date(Date.now() - LOOKBACK_DAYS * 86_400_000).toISOString();
    const txs = await paystack<{ reference: string; status: string; amount: number; channel?: string; customer?: { email?: string } }[]>(
      `/transaction?customer=${customer.id}&status=success&from=${encodeURIComponent(from)}&perPage=50`
    );

    let credited = 0;
    for (const t of txs) {
      // Only this customer's own payments.
      if (t.customer?.email && t.customer.email.toLowerCase() !== user.email.toLowerCase()) continue;
      const known = await prisma.paymentTransaction.findFirst({
        where: { OR: [{ providerRef: t.reference }, { id: t.reference }], status: 'success' },
        select: { id: true },
      });
      if (known) continue;
      const result = await settleSuccessfulCharge(t as Parameters<typeof settleSuccessfulCharge>[0]);
      if (result.applied) credited++;
      log.info({ reference: t.reference, result }, 'Missed Paystack payment settled by wallet sync');
    }
    return NextResponse.json({ success: true, data: { credited } });
  } catch (error) {
    log.warn({ error: (error as Error).message }, 'Wallet sync with Paystack failed');
    return NextResponse.json({ success: true, data: { credited: 0, skipped: true } });
  }
});
