// Shared handler: used by /api/payments/initialize (main app, Supabase session)
// and by the rider API for wallet top-ups by card, with the same rules.
import { NextRequest, NextResponse } from 'next/server';
import { getSetting } from '@/lib/integration-settings';
import { type ApiContext } from '@/lib/api-handler';
import { type InitializePaymentInput } from '@/lib/schemas';
import { feeFor } from '@/lib/fees';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const PAYSTACK_BASE_URL = 'https://api.paystack.co';

/**
 * POST /api/payments/initialize
 * Initialize a payment with Paystack and return the authorization URL.
 */
export const paymentInitialize = async (req: NextRequest, ctx: ApiContext & { validatedBody: InitializePaymentInput }): Promise<NextResponse> => {
        const log = logger.child({ requestId: ctx.requestId, route: 'payments/initialize' });
        const { orderId, orderIds, loanId, repaymentId, callbackUrl, metadata, channels } = ctx.validatedBody;
        let amount = ctx.validatedBody.amount;

        try {
          const targetOrderIds = orderIds?.length ? [...new Set(orderIds)] : orderId ? [orderId] : [];
          // Order(s) are paid at their own combined total (bikes + delivery), never a figure sent by the device.
          if (targetOrderIds.length > 0) {
            const orders = await prisma.order.findMany({
              where: { id: { in: targetOrderIds } },
              select: { id: true, userId: true, status: true, totalAmount: true },
            });
            if (orders.length !== targetOrderIds.length || orders.some((o) => o.userId !== ctx.user.sub)) {
              return NextResponse.json({ error: 'Order not found' }, { status: 404 });
            }
            if (orders.some((o) => o.status !== 'pending')) {
              return NextResponse.json({ error: 'One or more orders have already been paid.' }, { status: 409 });
            }
            amount = orders.reduce((sum, o) => sum + Number(o.totalAmount), 0);
          }

          // "Pay now" for an instalment: the money goes into the customer's wallet first, then the
          // wallet pays the instalment straight away (lib/wallet-collect.ts after settlement), so
          // every plan payment is collected from the wallet. Only their own instalment.
          let payFor: string | null = null;
          if (repaymentId && targetOrderIds.length === 0) {
            const r = await prisma.repayment.findUnique({ where: { id: repaymentId }, select: { userId: true, status: true } });
            if (!r || r.userId !== ctx.user.sub) return NextResponse.json({ error: 'Payment not found' }, { status: 404 });
            if (r.status === 'paid') return NextResponse.json({ error: 'This payment has already been made.' }, { status: 409 });
            payFor = repaymentId;
          }

          // Wallet top-up by card (incl. "Pay now"): the customer pays the transaction charge on top,
          // and the wallet gets the full amount they asked for.
          const isTopUp = targetOrderIds.length === 0 && (!!payFor || (metadata as Record<string, unknown> | undefined)?.purpose === 'wallet_topup');
          const fee = isTopUp ? (await feeFor('card', amount)).charge : 0;
          const walletAmount = amount;
          if (fee > 0) amount = amount + fee;

          // ---- Create local transaction record ----
          const transaction = await prisma.paymentTransaction.create({
            data: {
              userId: ctx.user.sub,
              orderId: targetOrderIds[0] || null,
              loanId: loanId || null,
              repaymentId: payFor ? null : repaymentId || null,
              provider: 'paystack',
              amount,
              currency: 'NGN',
              status: 'initiated',
              idempotencyKey: req.headers.get('idempotency-key') || null,
              metadata: {
                ...(metadata as object || {}),
                ...(targetOrderIds.length > 0 ? { orderIds: targetOrderIds } : {}),
                ...(payFor ? { purpose: 'wallet_topup', payFor } : {}),
                ...(isTopUp ? { walletAmount, fee } : {}),
              },
            },
          });

          // ---- Call Paystack Initialize ----
          const paystackResponse = await fetch(`${PAYSTACK_BASE_URL}/transaction/initialize`, {
            method: 'POST',
            headers: {
              'Authorization': `Bearer ${(await getSetting('PAYSTACK_SECRET_KEY')) ?? ''}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              email: ctx.user.email,
              amount: Math.round(amount * 100), // Paystack uses kobo (1 NGN = 100 kobo)
              reference: transaction.id,
              // e.g. "Debit card" chosen in the app: open Paystack straight on the card form.
              ...(channels?.length ? { channels } : {}),
              // Paid from the app: Paystack brings the customer back into the app, which checks the payment.
              callback_url: callbackUrl
                || ((metadata as Record<string, unknown> | undefined)?.source === 'mobile'
                  ? `${process.env.NEXT_PUBLIC_APP_URL}/app-return?to=payment-done`
                  : `${process.env.NEXT_PUBLIC_APP_URL}/checkout/callback`),
              metadata: {
                transaction_id: transaction.id,
                user_id: ctx.user.sub,
                order_id: orderId,
                loan_id: loanId,
                ...metadata,
              },
            }),
          });

          const paystackData = await paystackResponse.json();

          if (!paystackData.status) {
            log.error({ paystackData }, 'Paystack initialization failed');
            await prisma.paymentTransaction.update({
              where: { id: transaction.id },
              data: { status: 'failed' },
            });
            return NextResponse.json(
              { error: 'Payment initialization failed', details: paystackData.message },
              { status: 502 }
            );
          }

          // ---- Update transaction with Paystack reference ----
          await prisma.paymentTransaction.update({
            where: { id: transaction.id },
            data: {
              providerRef: paystackData.data.reference,
              status: 'pending',
            },
          });

          log.info({ transactionId: transaction.id }, 'Payment initialized');

          return NextResponse.json({
            success: true,
            data: {
              authorizationUrl: paystackData.data.authorization_url,
              accessCode: paystackData.data.access_code,
              reference: paystackData.data.reference,
              transactionId: transaction.id,
              ...(isTopUp ? { walletAmount, fee, total: amount } : {}),
            },
          });
        } catch (error) {
          log.error({ error }, 'Payment initialization error');
          return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
        }
      };

