// ============================================================
// Mono KYC orchestration — Mono Prove (live selfie + NIN check)
// Replaces Smile ID & Bytid so every KYC check (NIN, BVN, liveness, address)
// runs through Mono.
// ============================================================
import type { Logger } from 'pino';
import { namesMatch, normalizeDob } from './bvn-matching';
import { decryptField, encryptField } from './field-encryption';
import { fetchMonoProveCustomer, monoEnabled, MonoLookupError, type MonoProveCustomer } from './mono';
import { enqueueNotification } from './queue';
import prisma from './prisma';
import { ninHashField } from './identity-uniqueness';

export const MONO_LIVENESS_CHECKS_PER_DAY = 5;

export const monoReference = (kind: 'l2' | 'l1nin', id: string) =>
  `dandoev_${kind}_${id}`.replace(/[^a-zA-Z0-9_-]/g, '_');

export type MonoLevel2Outcome =
  | { state: 'pending' }
  | { state: 'done'; status: 'clear' | 'attention' | 'block' | 'error'; reason: string | null; message: string };

const MESSAGES: Record<string, string> = {
  clear: 'Your NIN and live selfie verification via Mono is complete.',
  attention: 'Thanks — our team is reviewing your Mono verification. This usually takes less than a day.',
  nin_not_found: 'Mono could not confirm that NIN with NIMC. Please check the 11 digits and try again.',
  face_not_matched: 'Your live selfie did not match your NIMC photo. Please try again in good light, or upload your ID instead.',
  liveness_failed: 'We could not confirm a live selfie. Please try again in good light, facing the camera.',
  liveness_expired: 'Your Mono verification session expired. Please start again.',
  cancelled: 'Verification was cancelled before completion. Tap Start to try again.',
  name_mismatch: 'The name on your NIN record did not match your profile. Our team will review it shortly.',
};

const messageFor = (status: string, reason: string | null) =>
  status === 'clear' || status === 'attention'
    ? MESSAGES[status]
    : MESSAGES[reason || ''] || 'We could not finish your Mono selfie check. Please try again.';

export async function monoKycEnabled(): Promise<boolean> {
  return monoEnabled();
}

export function mapProveDecision(raw: MonoProveCustomer & { event?: string }): {
  pending: boolean;
  status: 'clear' | 'attention' | 'block' | 'error';
  reason: string | null;
  livenessPassed: boolean | null;
} {
  const s = (raw.status || '').toLowerCase();
  const ev = (raw.event || '').toLowerCase();

  if (ev === 'mono.prove.data_verification_initiated' || s === 'pending' || s === 'initiated') {
    return { pending: true, status: 'clear', reason: null, livenessPassed: null };
  }
  if (ev === 'mono.prove.data_verification_cancelled' || s === 'cancelled') {
    return { pending: false, status: 'error', reason: 'cancelled', livenessPassed: false };
  }
  if (ev === 'mono.prove.data_verification_expired' || s === 'expired') {
    return { pending: false, status: 'error', reason: 'liveness_expired', livenessPassed: false };
  }
  if (ev === 'mono.prove.data_verification_awaiting_review' || s === 'awaiting_review' || s === 'review' || s === 'manual_review') {
    return { pending: false, status: 'attention', reason: raw.reason || 'review_required', livenessPassed: raw.liveness_passed ?? true };
  }
  if (ev === 'mono.prove.data_verification_rejected' || s === 'rejected') {
    return { pending: false, status: 'block', reason: raw.reason || 'face_not_matched', livenessPassed: raw.liveness_passed ?? false };
  }
  if (ev === 'mono.prove.data_verification_failed' || s === 'failed') {
    return { pending: false, status: 'block', reason: raw.reason || 'liveness_failed', livenessPassed: raw.liveness_passed ?? false };
  }
  if (ev === 'mono.prove.data_verification_successful' || s === 'successful' || s === 'verified' || s === 'completed') {
    return { pending: false, status: 'clear', reason: null, livenessPassed: raw.liveness_passed ?? true };
  }
  return { pending: true, status: 'clear', reason: null, livenessPassed: null };
}

/**
 * Finish a Mono Prove verification job. Safe to call both on return from the
 * Mono Prove page and from the Mono webhook — only the first caller settles it.
 */
export async function finishMonoProveJob(
  jobId: string,
  log: Logger,
  webhookPayload?: MonoProveCustomer & { event?: string }
): Promise<MonoLevel2Outcome> {
  const job = await prisma.smileIdJob.findUnique({ where: { id: jobId } });
  if (!job) throw new Error('Verification job not found');
  if (job.status !== 'initiated') {
    return {
      state: 'done',
      status: job.status as 'clear' | 'attention' | 'block' | 'error',
      reason: job.reason,
      message: messageFor(job.status, job.reason),
    };
  }

  let proveData: MonoProveCustomer & { event?: string };
  if (webhookPayload) {
    proveData = webhookPayload;
  } else {
    const ref = job.smileJobId || monoReference('l2', job.id);
    try {
      proveData = await fetchMonoProveCustomer(ref);
    } catch (err) {
      if (err instanceof MonoLookupError && err.status === 404) {
        return { state: 'pending' };
      }
      throw err;
    }
  }

  const mapped = mapProveDecision(proveData);
  if (mapped.pending) return { state: 'pending' };

  const { count } = await prisma.smileIdJob.updateMany({
    where: { id: jobId, status: 'initiated', submittedAt: null },
    data: { submittedAt: new Date(), livenessPassed: mapped.livenessPassed },
  });
  if (count === 0) {
    const current = await prisma.smileIdJob.findUnique({ where: { id: jobId }, select: { status: true, reason: true } });
    if (!current || current.status === 'initiated') return { state: 'pending' };
    return {
      state: 'done',
      status: current.status as 'clear' | 'attention' | 'block' | 'error',
      reason: current.reason,
      message: messageFor(current.status, current.reason),
    };
  }

  const user = await prisma.user.findUnique({
    where: { id: job.userId },
    select: { firstName: true, lastName: true, dateOfBirth: true },
  });

  const ninInfo = proveData.identities?.nin;
  const custInfo = proveData.customer;
  const firstName = ninInfo?.first_name ?? ninInfo?.firstname ?? custInfo?.first_name ?? custInfo?.name?.split(/\s+/)[0];
  const lastName = ninInfo?.last_name ?? ninInfo?.surname ?? custInfo?.last_name ?? custInfo?.name?.split(/\s+/).slice(-1)[0];
  const fullName = [firstName, ninInfo?.middle_name ?? ninInfo?.middlename, lastName].filter(Boolean).join(' ').trim() || custInfo?.name || null;
  const rawDob = ninInfo?.dob ?? ninInfo?.date_of_birth ?? ninInfo?.birthdate ?? custInfo?.dob ?? custInfo?.date_of_birth ?? null;
  const nimcDob = normalizeDob(rawDob);

  const nameMatched =
    user && (firstName || lastName)
      ? namesMatch({ firstName: user.firstName, lastName: user.lastName }, { first_name: firstName, last_name: lastName })
      : null;
  const profileDob = user?.dateOfBirth ? user.dateOfBirth.toISOString().slice(0, 10) : null;
  const dobMatched = nimcDob && profileDob ? nimcDob === profileDob : null;

  let finalStatus = mapped.status;
  let finalReason = mapped.reason;
  if (finalStatus === 'clear' && nameMatched === false) {
    finalStatus = 'attention';
    finalReason = 'name_mismatch';
  }

  let decryptedNin: string | null = null;
  if (job.idNumberEncrypted) {
    try {
      decryptedNin = decryptField(job.idNumberEncrypted);
    } catch {
      decryptedNin = null;
    }
  }
  const ninFromProve = ninInfo?.nin || ninInfo?.number || decryptedNin;

  await prisma.$transaction(async (tx) => {
    await tx.smileIdJob.update({
      where: { id: jobId },
      data: {
        status: finalStatus,
        reason: finalReason,
        nimcFullName: fullName,
        nimcDob,
        nameMatched,
        dobMatched,
        idNumberEncrypted: null,
        completedAt: new Date(),
      },
    });
    if (finalStatus === 'clear') {
      await tx.user.update({
        where: { id: job.userId },
        data: {
          ninVerified: true,
          ninVerifiedAt: new Date(),
          ...(ninFromProve && /^\d{11}$/.test(ninFromProve) ? { ninNumber: encryptField(ninFromProve), ...ninHashField(ninFromProve) } : {}),
        },
      });
    }
    await tx.auditLog.create({
      data: {
        userId: job.userId,
        action: `mono_prove_${finalStatus}`,
        resource: 'smile_id_job',
        resourceId: jobId,
        details: `Mono Prove selfie + NIN verification (NIN ending ${job.idNumberLast4}): ${finalStatus}${finalReason ? ` — ${finalReason}` : ''}.`,
      },
    });
  });

  await enqueueNotification({
    userId: job.userId,
    type: `mono_prove_${finalStatus}`,
    title: 'Identity verification update',
    message: messageFor(finalStatus, finalReason),
    channels: ['push'],
  }).catch(() => null);

  log.info({ jobId, finalStatus, finalReason }, 'Mono Prove verification settled');
  return {
    state: 'done',
    status: finalStatus,
    reason: finalReason,
    message: messageFor(finalStatus, finalReason),
  };
}
