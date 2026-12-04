import { NextRequest, NextResponse } from 'next/server';
import { verifyBytidSignature } from '@/lib/bytid';
import { finishBytidLevel2 } from '@/lib/bytid-level2';
import { syncAddressLink } from '@/lib/bytid-address';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/**
 * POST /api/webhooks/bytid
 * Bytid events carry no identity data, only ids: we fetch each result from Bytid ourselves.
 * Handled: liveness.completed (Level 2), address.completed (Level 3). Bytid retries on non-2xx
 * and needs a reply within 10 seconds; processing is idempotent, so retries are harmless.
 */
export async function POST(req: NextRequest) {
  const log = logger.child({ route: 'webhooks/bytid' });
  const rawBody = await req.text();

  if (!(await verifyBytidSignature(rawBody, req.headers.get('bytid-signature')))) {
    log.warn('Rejected Bytid webhook with invalid signature');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let event: { id?: string; type?: string; event?: string; data?: { id?: string; object?: string; reference?: string } };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const type = req.headers.get('bytid-event') || event.type || event.event || '';
  const objectId = event.data?.id;
  const elog = log.child({ type, eventId: req.headers.get('bytid-event-id') || event.id, objectId });

  try {
    if (type === 'liveness.completed' && objectId) {
      const job = await prisma.smileIdJob.findUnique({ where: { livenessSessionId: objectId }, select: { id: true } });
      if (job) await finishBytidLevel2(job.id, elog);
      else elog.warn('Liveness event for an unknown session');
    } else if (type === 'address.completed' && objectId) {
      const record = await prisma.addressVerification.findFirst({ where: { provider: 'bytid', providerId: objectId }, select: { id: true } });
      if (record) await syncAddressLink(record.id, elog);
      else elog.warn('Address event for an unknown link');
    } else {
      elog.info('Ignoring Bytid event');
    }
    return NextResponse.json({ received: true });
  } catch (error: any) {
    elog.error({ error: error.message }, 'Failed to process Bytid webhook');
    return NextResponse.json({ error: 'Processing failed' }, { status: 500 }); // Bytid retries
  }
}
