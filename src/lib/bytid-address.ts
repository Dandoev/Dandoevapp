// ============================================================
// Level 3 with Bytid: "address with phone location".
// The customer opens a link at home; Bytid checks the address exists and compares it
// with where their phone is. syncAddressLink() reads the result from Bytid and records
// it — from the webhook, when the customer's page refreshes, or an admin "refresh".
// ============================================================
import type { Logger } from 'pino';
import { extractAddressLink, getAddressLink, mapAddressLink } from './bytid';
import { enqueueNotification } from './queue';
import prisma from './prisma';

export async function syncAddressLink(recordId: string, log: Logger): Promise<{ status: string; changed: boolean }> {
  const record = await prisma.addressVerification.findUnique({ where: { id: recordId } });
  if (!record || record.provider !== 'bytid' || !record.providerId) throw new Error('Not a Bytid address verification');
  if (record.status !== 'requested') return { status: record.status, changed: false };

  const link = await getAddressLink(record.providerId);
  const { status, flagged } = mapAddressLink(link);
  const r = extractAddressLink(link);

  if (status === 'requested') {
    if (r.taskStatus !== record.taskStatus) {
      await prisma.addressVerification.update({ where: { id: record.id }, data: { taskStatus: r.taskStatus } });
    }
    return { status, changed: false };
  }

  // Only the first caller records the result.
  const { count } = await prisma.addressVerification.updateMany({
    where: { id: record.id, status: 'requested' },
    data: {
      status,
      taskStatus: r.taskStatus,
      isFlagged: flagged,
      agentLatitude: r.agentLatitude,
      agentLongitude: r.agentLongitude,
      distanceMeters: r.distanceMeters,
      agentNotes: r.agentNotes,
      linkUrl: null,
      completedAt: new Date(),
    },
  });
  if (count === 0) return { status, changed: false };

  await prisma.$transaction(async (tx) => {
    // A confirmed home address appears on the admin Fleet Map.
    if (status === 'verified' && !flagged && r.agentLatitude != null && r.agentLongitude != null) {
      await tx.locationCheckpoint.create({
        data: { userId: record.userId, source: 'home_address', latitude: r.agentLatitude, longitude: r.agentLongitude },
      });
    }
    await tx.auditLog.create({
      data: {
        userId: record.userId,
        action: `address_check_${status}`,
        resource: 'address_verification',
        resourceId: record.id,
        details:
          `Bytid address check with phone location: ${status}${flagged ? ' (partial match — needs review)' : ''}` +
          `${r.distanceMeters != null ? `, phone ${Math.round(r.distanceMeters)} m from the address` : ''}` +
          `${r.agentNotes.length ? `, reasons: ${r.agentNotes.join(', ')}` : ''}.`,
      },
    });
  });

  const message =
    status === 'verified' && !flagged
      ? 'Your home address has been verified.'
      : status === 'verified'
        ? 'Thanks — our team is checking your address result.'
        : status === 'unable_to_verify'
          ? 'Your address link expired. Please start again or upload a utility bill.'
          : "We couldn't confirm you were at that address. Our team will review it and contact you.";

  await enqueueNotification({
    userId: record.userId,
    type: `address_visit_${status}`,
    title: 'Address verification update',
    message,
    channels: ['push', 'email'],
  }).catch(() => null);

  log.info({ verificationId: record.id, status, flagged }, 'Bytid address result recorded');
  return { status, changed: true };
}
