import { NextRequest, NextResponse } from 'next/server';
import {
  verifyYouVerifySignature,
  getAddressVerification,
  mapAddressStatus,
  extractReport,
  type YouVerifyAddressReport,
} from '@/lib/youverify';
import { enqueueNotification } from '@/lib/queue';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/**
 * POST /api/webhooks/youverify
 * Receives `address.verification.completed`. YouVerify retries on any non-200,
 * so this is idempotent and replies quickly.
 */
export async function POST(req: NextRequest) {
  const log = logger.child({ route: 'webhooks/youverify' });
  const rawBody = await req.text();

  if (!(await verifyYouVerifySignature(rawBody, req.headers.get('x-yv-signature')))) {
    log.warn('Rejected YouVerify webhook with invalid signature');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let event: { event?: string; data?: YouVerifyAddressReport & { id?: string } };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  if (event.event !== 'address.verification.completed' || !event.data) {
    return NextResponse.json({ received: true });
  }

  const d = event.data;
  const ids = [d.id, d.verificationId, d.referenceId].filter((x): x is string => !!x);
  const record = ids.length
    ? await prisma.addressVerification.findFirst({
        where: { OR: [{ providerId: { in: ids } }, { referenceId: { in: ids } }, { verificationId: { in: ids } }] },
      })
    : null;
  if (!record) {
    log.warn({ ids }, 'YouVerify webhook for unknown address verification');
    return NextResponse.json({ received: true });
  }
  if (record.status !== 'requested') return NextResponse.json({ received: true }); // already processed

  try {
    // The full report has the agent's GPS position, distance and PDF; the webhook may not.
    let report: YouVerifyAddressReport = d;
    if (record.providerId) {
      try {
        report = { ...d, ...(await getAddressVerification(record.providerId)) };
      } catch (error: any) {
        log.warn({ error: error.message }, 'Could not fetch full YouVerify report; using webhook data');
      }
    }

    const status = mapAddressStatus(report.taskStatus ?? d.taskStatus, report.status ?? d.status);
    if (status === 'requested') {
      // e.g. "awaiting_qa" — not final yet; keep waiting for the next event.
      log.info({ taskStatus: report.taskStatus, status: report.status }, 'YouVerify result not final yet');
      await prisma.addressVerification.update({
        where: { id: record.id },
        data: { taskStatus: report.taskStatus ?? d.taskStatus ?? null, verificationId: d.verificationId ?? record.verificationId },
      });
      return NextResponse.json({ received: true });
    }

    const r = extractReport(report);
    await prisma.$transaction(async (tx) => {
      await tx.addressVerification.update({
        where: { id: record.id },
        data: {
          status,
          taskStatus: r.taskStatus,
          verificationId: d.verificationId ?? record.verificationId,
          isFlagged: r.isFlagged,
          agentLatitude: r.agentLatitude,
          agentLongitude: r.agentLongitude,
          distanceMeters: r.distanceMeters,
          agentNotes: r.agentNotes,
          reportUrl: r.reportUrl,
          completedAt: new Date(),
        },
      });

      // A confirmed home address appears on the admin Fleet Map.
      if (status === 'verified' && !r.isFlagged && r.agentLatitude != null && r.agentLongitude != null) {
        await tx.locationCheckpoint.create({
          data: { userId: record.userId, source: 'home_address', latitude: r.agentLatitude, longitude: r.agentLongitude },
        });
      }

      await tx.auditLog.create({
        data: {
          userId: record.userId,
          action: `address_visit_${status}`,
          resource: 'address_verification',
          resourceId: record.id,
          details: `YouVerify address visit: ${status}${r.isFlagged ? ' (flagged by agent)' : ''}.`,
        },
      });
    });

    const message =
      status === 'verified' && !r.isFlagged
        ? 'Your home address has been verified.'
        : status === 'verified'
          ? 'Your address visit is complete. Our team is checking the report.'
          : status === 'unable_to_verify'
            ? "Our agent couldn't confirm your address. Please book another visit or upload a utility bill."
            : status === 'not_verified'
              ? "We couldn't confirm you live at that address. Our team will review it and contact you."
              : 'Your address visit was cancelled. Please book another visit or upload a utility bill.';

    await enqueueNotification({
      userId: record.userId,
      type: `address_visit_${status}`,
      title: 'Address verification update',
      message,
      channels: ['push', 'email'],
    }).catch(() => null);

    log.info({ verificationId: record.id, status, flagged: r.isFlagged }, 'YouVerify result processed');
    return NextResponse.json({ received: true });
  } catch (error: any) {
    log.error({ error: error.message, verificationId: record.id }, 'Failed to process YouVerify webhook');
    return NextResponse.json({ error: 'Processing failed' }, { status: 500 });
  }
}
