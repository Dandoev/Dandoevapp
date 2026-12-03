// ============================================================
// Queue System — BullMQ Queues & Workers
// ============================================================
import { Queue, Worker, Job, type ConnectionOptions } from 'bullmq';
import logger from './logger';

// ---- Shared Connection ----

/**
 * `forProducer`: connections used to ADD jobs from web requests fail fast when Redis
 * is unreachable (enableOfflineQueue: false), so a request such as a Paystack webhook
 * gets an error it can handle instead of hanging until the client times out.
 * Worker connections keep waiting and reconnect when Redis comes back.
 */
function getConnection(forProducer = false): ConnectionOptions {
  const url = process.env.REDIS_URL || 'redis://localhost:6379';
  // Parse the URL to extract host, port, etc.
  const parsed = new URL(url);
  return {
    host: parsed.hostname || 'localhost',
    port: parseInt(parsed.port || '6379'),
    username: parsed.username || undefined,
    password: parsed.password ? decodeURIComponent(parsed.password) : undefined,
    ...(parsed.protocol === 'rediss:' ? { tls: {} } : {}), // hosted Redis (e.g. Upstash) uses TLS
    maxRetriesPerRequest: null, // Required by BullMQ
    ...(forProducer ? { enableOfflineQueue: false } : {}),
  };
}

/**
 * BullMQ waits for Redis to become ready before adding a job, and keeps waiting
 * while it reconnects. Cap that wait so a web request (e.g. a payment webhook)
 * fails within seconds when Redis is down instead of hanging. Callers treat the
 * error as "try again later" (webhooks reply 503 so the provider retries).
 */
const QUEUE_ADD_TIMEOUT_MS = 5_000;

function withQueueTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Job queue timeout: Redis connection unavailable')), QUEUE_ADD_TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// ---- Default Job Options ----

const defaultJobOptions = {
  attempts: 3,
  backoff: {
    type: 'exponential' as const,
    delay: 5000, // 5s → 25s → 125s
  },
  removeOnComplete: { count: 1000 },
  removeOnFail: { count: 5000 },
};

// ---- Queue Names ----

export const QUEUE_NAMES = {
  PAYMENT_PROCESSING: 'payment-processing',
  NOTIFICATION: 'notification',
  KYC_VERIFICATION: 'kyc-verification',
  RECONCILIATION: 'reconciliation',
  REPAYMENT_REMINDER: 'repayment-reminder',
} as const;

// ---- Queue Instances ----

const queues: Map<string, Queue> = new Map();

export function getQueue(name: string): Queue {
  if (!queues.has(name)) {
    queues.set(name, new Queue(name, {
      connection: getConnection(true),
      defaultJobOptions,
    }));
  }
  return queues.get(name)!;
}

// ---- Job Producers ----

export async function enqueuePaymentJob(data: {
  eventId: string;
  eventType: string;
  payload: unknown;
}): Promise<string> {
  const queue = getQueue(QUEUE_NAMES.PAYMENT_PROCESSING);
  const job = await withQueueTimeout(queue.add('process-payment', data, {
    jobId: data.eventId, // Prevents duplicate jobs for same event
  }));
  logger.info({ jobId: job.id, eventId: data.eventId }, 'Payment job enqueued');
  return job.id!;
}

import { broadcastNotification } from './realtime';

export async function enqueueNotification(data: {
  userId: string;
  type: string;
  title: string;
  message: string;
  channels?: ('email' | 'sms' | 'push' | 'whatsapp')[];
  payload?: Record<string, any>; // Pass extra data
  /** false when the caller already saved the in-app Activity entry (push/email only). */
  inApp?: boolean;
  /**
   * Send to these contacts instead of the user's own (e.g. a guarantor who
   * has no account). userId is then only for context: nothing is shown in
   * that user's app.
   */
  to?: { email?: string | null; phone?: string | null };
}): Promise<string> {
  // 1. Fire and forget real-time broadcast for active sessions
  if (!data.to) broadcastNotification({
    userId: data.userId,
    type: data.type,
    title: data.title,
    message: data.message,
    data: data.payload,
  }).catch(err => logger.error({ error: err.message }, 'Real-time broadcast failed in enqueueNotification'));

  // 2. Add to background worker queue for delivery (Email, Push, SMS)
  const queue = getQueue(QUEUE_NAMES.NOTIFICATION);
  const job = await withQueueTimeout(queue.add('send-notification', data));
  return job.id!;
}

export async function enqueueReconciliation(data: {
  type: 'payment' | 'overdue' | 'savings' | 'stale';
  dateRange?: { from: string; to: string };
}): Promise<string> {
  const queue = getQueue(QUEUE_NAMES.RECONCILIATION);
  const job = await withQueueTimeout(queue.add('reconcile', data));
  return job.id!;
}

// ---- Worker Factory ----

export function createWorker(
  queueName: string,
  processor: (job: Job) => Promise<void>,
  concurrency: number = 5
): Worker {
  const worker = new Worker(queueName, processor, {
    connection: getConnection(),
    concurrency,
  });

  worker.on('completed', (job) => {
    logger.info({ jobId: job.id, queue: queueName }, 'Job completed');
  });

  worker.on('failed', (job, error) => {
    logger.error({ jobId: job?.id, queue: queueName, error: error.message }, 'Job failed');
    if (job && job.attemptsMade >= (job.opts?.attempts || 3)) {
      logger.error(
        { jobId: job.id, queue: queueName },
        'Job moved to dead-letter queue after exhausting retries'
      );
    }
  });

  worker.on('error', (error) => {
    logger.error({ queue: queueName, error: error.message }, 'Worker error');
  });

  return worker;
}
