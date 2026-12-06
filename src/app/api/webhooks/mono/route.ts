import { NextRequest, NextResponse } from 'next/server';
import { verifyMonoSignature } from '@/lib/mono';
import { deduplicateWebhookEvent } from '@/lib/webhook';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { applyMandateUpdate } from '@/lib/mandate-service';
import { settleSuccessfulCharge } from '@/lib/payment-settlement';
import { onAccountConnected, onAccountUpdated, onCreditworthiness } from '@/lib/credit-check';
import { finishMonoProveJob } from '@/lib/mono-kyc';

/**
 * POST /api/webhooks/mono
 * Handles async events from Mono (e.g. statement ready, account updated).
 */
export async function POST(req: NextRequest) {
  const log = logger.child({ route: 'webhooks/mono' });

  const rawBody = await req.text();
  const signature = req.headers.get('mono-webhook-secret') || '';

  // 1. Verify signature
  if (!(await verifyMonoSignature(rawBody, signature))) {
    log.warn('Invalid Mono webhook signature');
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let event: { event: string; event_id?: string; data: Record<string, any> };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  // Mandate events share the mandate id, so prefer Mono's event_id (same across retries).
  const eventId = `mono_${event.event_id || `${event.event}_${event.data?.id ?? event.data?.reference_number ?? Date.now()}`}`;
  const isDuplicate = await deduplicateWebhookEvent('mono', eventId, event.event, event.data);
  if (isDuplicate) {
    return NextResponse.json({ received: true });
  }

  log.info({ event: event.event, eventId }, 'Processing Mono webhook event');

  try {
    switch (event.event) {
      case 'mono.events.account_updated': {
        // Mono finished reading the account (data_status AVAILABLE / PARTIAL / UNAVAILABLE).
        const accountId = event.data?.account?._id;
        if (accountId) {
          await prisma.user.updateMany({
            where: { monoAccountId: accountId },
            data: { monoStatus: 'linked' },
          });
          log.info({ accountId, dataStatus: event.data?.meta?.data_status }, 'Mono account updated');
        }
        await onAccountUpdated(event.data);
        break;
      }

      case 'mono.events.account_connected': {
        // A customer linked their bank on a Mono link page. The account id is data.id.
        log.info({ accountId: event.data?.id, ref: event.data?.meta?.ref }, 'Mono account connected');
        await onAccountConnected(event.data);
        break;
      }

      case 'mono.events.account_credit_worthiness': {
        log.info({ account: event.data?.account, status: event.data?.status }, 'Mono creditworthiness result');
        await onCreditworthiness(event.data as any);
        break;
      }

      default:
        if (event.event?.startsWith('mono.prove.')) {
          const ref = event.data?.reference ? String(event.data.reference) : null;
          const sid = event.data?.id ? String(event.data.id) : null;
          const job = await prisma.smileIdJob.findFirst({
            where: {
              provider: 'mono',
              OR: [...(ref ? [{ smileJobId: ref }] : []), ...(sid ? [{ livenessSessionId: sid }] : [])],
            },
            select: { id: true },
          });
          if (!job) {
            log.warn({ event: event.event, ref, sid }, 'Mono Prove event for unknown job');
            break;
          }
          await finishMonoProveJob(job.id, log, { ...event.data, event: event.event });
          break;
        }
        if (event.event?.startsWith('events.mandates.debit.')) {
          await handleDebitEvent(event.event, event.data, log);
          break;
        }
        if (event.event?.startsWith('events.mandates.') || event.event?.startsWith('events.mandate.action.')) {
          const m = event.data ?? {};
          const row = await prisma.debitMandate.findFirst({
            where: { OR: [...(m.id ? [{ monoMandateId: String(m.id) }] : []), ...(m.reference ? [{ reference: String(m.reference) }] : [])] },
          });
          if (!row) {
            log.warn({ event: event.event }, 'Mandate event for an unknown mandate');
            break;
          }
          await applyMandateUpdate(row, { ...m, id: m.id ? String(m.id) : undefined }, event.event);
          break;
        }
        log.info({ event: event.event }, 'Unhandled Mono event type');
    }

    return NextResponse.json({ received: true });
  } catch (error: any) {
    log.error({ error: error.message }, 'Mono webhook processing error');
    
    const isRetryable = error.message?.includes('Prisma') || 
                       error.message?.includes('connection') || 
                       error.message?.includes('timeout');

    if (isRetryable) {
      return NextResponse.json({ error: 'Service Unavailable' }, { status: 503 });
    }

    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}

/** A debit on a mandate finished (or failed). Settles the repayment exactly once. */
async function handleDebitEvent(name: string, d: Record<string, any>, log: typeof logger) {
  const refs = [d.reference_number, d.reference, d.meta?.reference].filter(Boolean).map(String);
  if (!refs.length) return log.warn({ name }, 'Debit event without a reference');
  const txn = await prisma.paymentTransaction.findFirst({ where: { provider: 'mono', providerRef: { in: refs } } });
  if (!txn) return log.warn({ refs }, 'Debit event for an unknown transaction');

  if (name.endsWith('.successful')) {
    // Mono's amount is in kobo; fall back to what we asked for.
    const kobo = Number(d.amount) > 0 ? Number(d.amount) : Math.round(Number(txn.amount) * 100);
    const result = await settleSuccessfulCharge({ reference: txn.providerRef!, status: 'success', amount: kobo, channel: 'mono_direct_debit' });
    log.info({ result }, 'Mono debit settled');
  } else if (name.endsWith('.failed')) {
    await prisma.paymentTransaction.updateMany({ where: { id: txn.id, status: 'pending' }, data: { status: 'failed' } });
    // Let the next collection run try the card instead.
    if (txn.repaymentId) {
      await prisma.repayment.updateMany({ where: { id: txn.repaymentId, status: { in: ['upcoming', 'failed'] } }, data: { status: 'failed', retryCount: { increment: 1 } } });
    }
    log.warn({ reason: d.response_message ?? d.message }, 'Mono debit failed');
  }
  // processing / partial: wait for the final event.
}
