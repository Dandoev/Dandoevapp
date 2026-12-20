import { NextRequest, NextResponse } from 'next/server';
import { verifyPaystackSignature, deduplicateWebhookEvent, updateWebhookEventStatus, PAYSTACK_EVENTS } from '@/lib/webhook';
import { enqueuePaymentJob } from '@/lib/queue';
import { settleSuccessfulCharge } from '@/lib/payment-settlement';
import { handleTransferEvent } from '@/lib/payouts';
import prisma from '@/lib/prisma';
import { applyPaystackUpdate } from '@/lib/mandate-service';
import { mandateEventFields, paystackMandateStatus } from '@/lib/paystack-direct-debit';
import logger from '@/lib/logger';

/**
 * POST /api/webhooks/paystack
 * Handles incoming Paystack webhook events.
 *
 * Flow:
 * 1. Verify HMAC-SHA512 signature
 * 2. Deduplicate by event ID
 * 3. Enqueue to BullMQ for async processing
 * 4. Return 200 immediately (Paystack requires < 5s response)
 */
export async function POST(req: NextRequest) {
  const log = logger.child({ route: 'webhooks/paystack' });

  try {
    // ---- Read raw body for signature verification ----
    const rawBody = await req.text();
    const signature = req.headers.get('x-paystack-signature');

    if (!signature) {
      log.warn('Missing x-paystack-signature header');
      return NextResponse.json({ error: 'Missing signature' }, { status: 401 });
    }

    // ---- Verify Signature ----
    if (!(await verifyPaystackSignature(rawBody, signature))) {
      log.warn('Invalid Paystack webhook signature');
      return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
    }

    // ---- Parse Event ----
    let event: { event: string; data: Record<string, unknown> };
    try {
      event = JSON.parse(rawBody);
    } catch {
      return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
    }

    const eventId = `${event.event}:${(event.data.reference as string) || (event.data.id as string) || Date.now()}`;

    log.info({ eventType: event.event, eventId }, 'Webhook received');

    // ---- Deduplicate ----
    // Payment settlement is idempotent, so a stored event that was never processed is retried.
    const isDuplicate = await deduplicateWebhookEvent(
      'paystack',
      eventId,
      event.event,
      event.data,
      true
    );

    if (isDuplicate) {
      return NextResponse.json({ received: true });
    }

    // ---- Route by Event Type ----
    switch (event.event) {
      case PAYSTACK_EVENTS.CHARGE_SUCCESS: {
        const data = event.data as any;
        // Keep a reusable card for future charges. A bank direct debit (its authorization is
        // the mandate, kept on the DebitMandate row) must not replace the rider's card.
        const auth = data?.authorization;
        const customerCode = data?.customer?.customer_code;
        const isBankDebit = auth?.channel === 'direct_debit' || data?.channel === 'direct_debit' || auth?.card_type === 'mandate';
        if (!isBankDebit && auth?.reusable && auth?.authorization_code && data?.customer?.email) {
          try {
            await (prisma.user as any).updateMany({
              where: { email: data.customer.email },
              data: {
                paystackAuthCode: auth.authorization_code,
                ...(customerCode ? { paystackCustomerCode: customerCode } : {}),
              },
            });
            log.info({ email: data.customer.email }, 'Saved Paystack authorization_code for direct debit');
          } catch (err: any) {
            log.error({ error: err.message }, 'Failed to save Paystack auth code');
          }
        }
        // Settle straight away (repayment, order, wallet top-up, transfer into a customer's
        // account). Bank transfers into a dedicated account are only ever settled here, so this
        // must not depend on the background worker. The queue is only a fallback.
        try {
          const result = await settleSuccessfulCharge(data);
          await updateWebhookEventStatus(eventId, 'processed').catch(() => null);
          log.info({ eventId, result }, 'Charge settled from webhook');
        } catch (err: any) {
          log.error({ eventId, error: err.message }, 'Settling charge failed: queued for retry');
          await updateWebhookEventStatus(eventId, 'failed', err.message).catch(() => null);
          await enqueuePaymentJob({ eventId, eventType: event.event, payload: event.data }).catch(() => null);
        }
        break;
      }
      case PAYSTACK_EVENTS.TRANSFER_SUCCESS:
      case PAYSTACK_EVENTS.TRANSFER_FAILED:
      case 'transfer.reversed': {
        // Withdrawals and account-closure refunds: settled here; a failed one goes back to the wallet.
        try {
          await handleTransferEvent(event.event, event.data as any);
          await updateWebhookEventStatus(eventId, 'processed').catch(() => null);
        } catch (err: any) {
          log.error({ eventId, error: err.message }, 'Transfer event failed: queued for retry');
          await updateWebhookEventStatus(eventId, 'failed', err.message).catch(() => null);
          await enqueuePaymentJob({ eventId, eventType: event.event, payload: event.data }).catch(() => null);
        }
        break;
      }
      case 'direct_debit.authorization.created':
      case 'direct_debit.authorization.active': {
        // The rider approved a direct debit (created), or it can now be charged (active).
        // The details may be at the top of data or inside data.authorization.
        const d = mandateEventFields(event.data);
        try {
          let row = d.reference || d.authorizationCode
            ? await prisma.debitMandate.findFirst({
              where: {
                provider: 'paystack',
                OR: [
                  ...(d.reference ? [{ reference: d.reference }] : []),
                  ...(d.authorizationCode ? [{ authorizationCode: d.authorizationCode }] : []),
                ],
              },
            })
            : null;
          // No reference in the event: the customer's newest Paystack set-up still waiting for it.
          if (!row && (d.customerCode || d.email)) {
            const user = await prisma.user.findFirst({
              where: { OR: [...(d.customerCode ? [{ paystackCustomerCode: d.customerCode }] : []), ...(d.email ? [{ email: d.email }] : [])] },
              select: { id: true },
            });
            if (user) {
              row = await prisma.debitMandate.findFirst({
                where: { userId: user.id, provider: 'paystack', authorizationCode: null, status: { in: ['initiated', 'approved'] }, createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } },
                orderBy: { createdAt: 'desc' },
              });
            }
          }
          if (row) {
            await applyPaystackUpdate(row, {
              status: paystackMandateStatus({ event: event.event, active: d.active }),
              authorizationCode: d.authorizationCode,
              bank: d.bank,
              accountNumber: d.last4,
            });
            // Lets us list the customer's mandates later (account number, revoked or not).
            if (d.customerCode) {
              await prisma.user.updateMany({ where: { id: row.userId, paystackCustomerCode: null }, data: { paystackCustomerCode: d.customerCode } }).catch(() => null);
            }
          } else {
            log.warn({ reference: d.reference, customer: d.customerCode }, 'Direct-debit event for a mandate we did not start');
          }
          await updateWebhookEventStatus(eventId, 'processed').catch(() => null);
        } catch (err: any) {
          // Stored as failed: Paystack retries, and the retry is let through (idempotent).
          log.error({ eventId, error: err.message }, 'Direct-debit event failed');
          await updateWebhookEventStatus(eventId, 'failed', err.message).catch(() => null);
          return NextResponse.json({ error: 'Retry later' }, { status: 500 });
        }
        break;
      }
      case PAYSTACK_EVENTS.REFUND_PROCESSED: {
        await enqueuePaymentJob({ eventId, eventType: event.event, payload: event.data });
        break;
      }

      default:
        log.info({ eventType: event.event }, 'Unhandled webhook event type — logged');
    }

    // ---- Return 200 immediately ----
    return NextResponse.json({ received: true });
  } catch (error: any) {
    log.error({ error: error.message }, 'Webhook processing error');
    
    // If it's a Prisma connection error or similar retryable infra error, return 503
    const isRetryable = error.message?.includes('Prisma') || 
                       error.message?.includes('connection') || 
                       error.message?.includes('timeout');

    if (isRetryable) {
      return NextResponse.json({ error: 'Service Unavailable' }, { status: 503 });
    }

    // Still return 200 for logical errors to prevent Paystack from retrying indefinitely
    return NextResponse.json({ received: true });
  }
}
