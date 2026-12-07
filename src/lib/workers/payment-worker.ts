import { Job } from 'bullmq';
import prisma from '../prisma';
import logger from '../logger';
import { settleSuccessfulCharge } from '../payment-settlement';
import { handleTransferEvent } from '../payouts';

export async function processPaymentJob(job: Job) {
  const { eventId, eventType, payload } = job.data as {
    eventId: string;
    eventType: string;
    payload: any;
  };

  logger.info({ jobId: job.id, eventId, eventType }, 'Processing payment job');

  try {
    // 1. Handle event types
    switch (eventType) {
      case 'charge.success':
        await handleChargeSuccess(payload);
        break;
      
      case 'transfer.success':
      case 'transfer.failed':
      case 'transfer.reversed':
        await handleTransferEvent(eventType, payload);
        break;

      default:
        logger.warn({ eventType }, 'Unhandled payment event type');
    }

    // 2. Update WebhookEvent status to processed
    await prisma.webhookEvent.update({
      where: { eventId },
      data: { status: 'processed', processedAt: new Date() },
    });

  } catch (error: any) {
    logger.error({ jobId: job.id, error: error.message }, 'Payment job processing failed');
    // Update WebhookEvent status to failed
    await prisma.webhookEvent.update({
      where: { eventId },
      data: { status: 'failed', errorMessage: error.message },
    });
    throw error; // Re-throw to trigger BullMQ retry logic
  }
}

async function handleChargeSuccess(payload: any) {
  const result = await settleSuccessfulCharge(payload);
  logger.info({ reference: payload.reference, result }, 'Charge settled');
}
