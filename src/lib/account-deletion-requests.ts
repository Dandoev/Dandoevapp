// ============================================================
// Account deletion requests, as the customer sees them. Shared by the DandoEv
// app (/api/user/account/deletion-request) and the DandoEv Riders app
// (/api/rider/account/deletion-request): one queue, reviewed by staff in
// Admin → Account Deletions, approved with performAccountDeletion().
// ============================================================
import prisma from './prisma';
import { checkDeletionEligibility, DELETION_REVIEW_DAYS } from './account-deletion';

export type DeletionSource = 'app' | 'rider_app';

type Row = { id: string; status: string; rejectionReason: string | null; requestedAt: Date; reviewedAt: Date | null; completedAt: Date | null };

export function serializeDeletionRequest(r: Row | null) {
  if (!r) return null;
  return {
    id: r.id,
    status: r.status,
    rejectionReason: r.rejectionReason,
    requestedAt: r.requestedAt.toISOString(),
    reviewedAt: r.reviewedAt?.toISOString() ?? null,
    completedAt: r.completedAt?.toISOString() ?? null,
  };
}

/** The user's latest request and the codes of anything that would stop approval. */
export async function deletionStatus(userId: string) {
  const [latest, eligibility] = await Promise.all([
    prisma.accountDeletionRequest.findFirst({ where: { userId }, orderBy: { requestedAt: 'desc' } }),
    checkDeletionEligibility(userId),
  ]);
  return { request: serializeDeletionRequest(latest), reviewDays: DELETION_REVIEW_DAYS, blockers: eligibility.blockers.map((b) => b.code) };
}

/** Send a request for staff to review. One open request at a time: returns the open one if there is one. */
export async function requestDeletion(userId: string, rawReason: unknown, source: DeletionSource, meta: { ip?: string | null; userAgent?: string | null }) {
  const reason = typeof rawReason === 'string' ? rawReason.trim().slice(0, 1000) || null : null;

  const existing = await prisma.accountDeletionRequest.findFirst({ where: { userId, status: 'pending' } });
  if (existing) {
    return { created: false, message: 'Your deletion request is already under review.', request: serializeDeletionRequest(existing), reviewDays: DELETION_REVIEW_DAYS };
  }

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!user) return null;

  const request = await prisma.accountDeletionRequest.create({ data: { userId, reason } });
  await prisma.auditLog.create({
    data: {
      userId,
      action: 'account_deletion_requested',
      resource: 'account_deletion_request',
      resourceId: request.id,
      details: source === 'rider_app'
        ? 'User requested account deletion from the DandoEv Riders app; awaiting admin review.'
        : 'User requested account deletion; awaiting admin review.',
      ipAddress: meta.ip ?? null,
      userAgent: meta.userAgent ?? null,
    },
  });
  return {
    created: true,
    message: `Your request has been submitted. Our team will review it within ${DELETION_REVIEW_DAYS} days.`,
    request: serializeDeletionRequest(request),
    reviewDays: DELETION_REVIEW_DAYS,
  };
}

/** Withdraw a pending request (the account is kept). False if there was none. */
export async function cancelDeletion(userId: string, source: DeletionSource, meta: { ip?: string | null }) {
  const { count } = await prisma.accountDeletionRequest.updateMany({
    where: { userId, status: 'pending' },
    data: { status: 'cancelled', reviewedAt: new Date() },
  });
  if (count === 0) return false;
  await prisma.auditLog.create({
    data: {
      userId,
      action: 'account_deletion_cancelled',
      resource: 'account_deletion_request',
      details: source === 'rider_app' ? 'User withdrew their account deletion request (Rider app).' : 'User withdrew their account deletion request.',
      ipAddress: meta.ip ?? null,
    },
  });
  return true;
}
