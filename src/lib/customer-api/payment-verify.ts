// Shared handler: used by /api/payments/verify/route.ts (main app, Supabase session)
// and by the rider API (/api/rider/…, rider session) with the same rules.
import { NextRequest, NextResponse } from 'next/server';
import { getSetting } from '@/lib/integration-settings';
import { type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { settleSuccessfulCharge } from '@/lib/payment-settlement';

const PAYSTACK_BASE_URL = 'https://api.paystack.co';

/**
 * GET /api/payments/verify?reference=xxx
 * Verify a payment transaction against Paystack and update local records.
 */
export const paymentVerifyGet = (
  async (req: NextRequest, ctx: ApiContext) => {
    const log = logger.child({ requestId: ctx.requestId, route: 'payments/verify' });
    const reference = new URL(req.url).searchParams.get('reference');

    if (!reference) {
      return NextResponse.json({ error: 'Reference is required' }, { status: 400 });
    }

    try {
      // ---- Verify with Paystack ----
      const paystackResponse = await fetch(
        `${PAYSTACK_BASE_URL}/transaction/verify/${encodeURIComponent(reference)}`,
        {
          headers: {
            Authorization: `Bearer ${(await getSetting('PAYSTACK_SECRET_KEY')) ?? ''}`,
          },
        }
      );

      const paystackData = await paystackResponse.json();

      if (!paystackData.status) {
        return NextResponse.json(
          { error: 'Verification failed', details: paystackData.message },
          { status: 400 }
        );
      }

      const txData = paystackData.data;

      // ---- Apply locally (no-op if the webhook already did) ----
      const transaction = await prisma.paymentTransaction.findFirst({
        where: { OR: [{ providerRef: reference }, { id: reference }] },
        select: { id: true, userId: true, status: true },
      });
      if (transaction && transaction.userId !== ctx.user.sub) {
        return NextResponse.json({ error: 'Transaction not found' }, { status: 404 });
      }
      if (txData.status === 'success') {
        await settleSuccessfulCharge(txData);
      } else if (transaction && ['failed', 'reversed'].includes(txData.status) && transaction.status !== 'success') {
        // 'abandoned' only means "not paid yet": the customer can still pay on the same Paystack
        // page (a bank transfer can take minutes), so it is not marked failed.
        await prisma.paymentTransaction.update({ where: { id: transaction.id }, data: { status: 'failed' } });
      }

      log.info({ reference, status: txData.status }, 'Payment verified');

      return NextResponse.json({
        success: true,
        data: {
          status: txData.status,
          amount: txData.amount / 100, // Convert from kobo to Naira
          currency: txData.currency,
          reference: txData.reference,
          paidAt: txData.paid_at,
          channel: txData.channel,
        },
      });
    } catch (error) {
      log.error({ error, reference }, 'Payment verification error');
      return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
  }
);
