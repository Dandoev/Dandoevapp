// ============================================================
// Level 2 with Bytid (while Smile ID is not set up)
//   1. start:  customer gives NIN + consent → we create a hosted liveness session
//   2. customer does the live selfie on Bytid's page and is sent back to /bnpl/kyc
//   3. finish: we read the liveness result from Bytid; if passed, NIN lookup + face
//              match against that session; record the decision.
// Step 3 runs when the customer comes back, or from the liveness.completed webhook,
// whichever is first (it is idempotent).
// ============================================================
import type { Logger } from 'pino';
import { namesMatch, normalizeDob } from './bvn-matching';
import { decryptField, encryptField } from './field-encryption';
import { uploadPrivateFile } from './storage';
import { enqueueNotification } from './queue';
import { smileConfig } from './smileid';
import { bytidConfig, bytidReference, decideLevel2, getLivenessSession, verifyNinWithLiveness } from './bytid';
import prisma from './prisma';

/** Checks a customer may start per day: each one is billed by Bytid. */
export const LEVEL2_CHECKS_PER_DAY = 3;

/** Bytid runs Level 2 only while Smile ID is not set up. */
export async function bytidLevel2Enabled() {
  const [bytid, smile] = await Promise.all([bytidConfig(), smileConfig()]);
  return bytid.enabled && !(smile.enabled && smile.callbackUrl);
}

export type Level2Outcome =
  | { state: 'pending' } // customer hasn't finished the live selfie yet
  | { state: 'need_nin' } // live selfie passed; waiting for the NIN to run the face match
  | { state: 'done'; status: 'clear' | 'attention' | 'block' | 'error'; reason: string | null; message: string };

const MESSAGES: Record<string, string> = {
  clear: 'Your NIN and face verification is complete. You can continue your application.',
  attention: 'Thanks — our team is reviewing your face verification. This usually takes less than a day.',
  nin_not_found: 'We could not find that NIN with NIMC. Please check the number and try again.',
  face_not_matched: 'Your live selfie did not match your NIMC photo. Please try again in good light, or upload your ID instead.',
  liveness_failed: 'We could not confirm a live selfie. Please try again in good light, facing the camera.',
  liveness_expired: 'The live selfie session expired. Please start again.',
  registry_unavailable: 'NIMC could not be reached just now. Please try again in a few minutes.',
};

const messageFor = (status: string, reason: string | null) =>
  status === 'clear' || status === 'attention' ? MESSAGES[status] : MESSAGES[reason || ''] || 'Something went wrong with your face verification. Please try again.';

/**
 * Finish a Bytid Level 2 job. Safe to call more than once and from several places:
 * only the first caller after the liveness check ends does the (billed) NIN face match.
 */
export async function finishBytidLevel2(jobId: string, log: Logger): Promise<Level2Outcome> {
  const job = await prisma.smileIdJob.findUnique({ where: { id: jobId } });
  if (!job || job.provider !== 'bytid' || !job.livenessSessionId) throw new Error('Not a Bytid Level 2 job');
  if (job.status !== 'initiated') {
    return { state: 'done', status: job.status as 'clear', reason: job.reason, message: messageFor(job.status, job.reason) };
  }

  // 1. The liveness verdict, from Bytid's server.
  const session = await getLivenessSession(job.livenessSessionId);
  if (session.status === 'pending') return { state: 'pending' };

  // Selfie first, NIN next: a passed selfie waits for the NIN (sent to /liveness/nin).
  if (!job.idNumberEncrypted && session.status === 'passed' && session.usable_for_face_match) {
    await prisma.smileIdJob.update({ where: { id: jobId }, data: { livenessPassed: true, livenessScore: session.score ?? null } });
    return { state: 'need_nin' };
  }

  // Claim the job so only one caller continues.
  const { count } = await prisma.smileIdJob.updateMany({
    where: { id: jobId, status: 'initiated', submittedAt: null },
    data: { submittedAt: new Date(), livenessPassed: session.status === 'passed', livenessScore: session.score ?? null },
  });
  if (count === 0) {
    const current = await prisma.smileIdJob.findUnique({ where: { id: jobId }, select: { status: true, reason: true } });
    if (!current || current.status === 'initiated') return { state: 'pending' }; // another request is finishing it
    return { state: 'done', status: current.status as 'clear', reason: current.reason, message: messageFor(current.status, current.reason) };
  }

  const record = async (data: Parameters<typeof prisma.smileIdJob.update>[0]['data'], status: string, reason: string | null) => {
    await prisma.$transaction(async (tx) => {
      await tx.smileIdJob.update({ where: { id: jobId }, data: { ...data, idNumberEncrypted: null, completedAt: new Date() } });
      await tx.auditLog.create({
        data: {
          userId: job.userId,
          action: `bytid_level2_${status}`,
          resource: 'smile_id_job',
          resourceId: jobId,
          details: `Bytid live selfie + NIN check (NIN ending ${job.idNumberLast4}): ${status}${reason ? ` — ${reason}` : ''}.`,
        },
      });
    });
  };

  if (session.status !== 'passed' || !session.usable_for_face_match) {
    const reason = session.status === 'expired' ? 'liveness_expired' : 'liveness_failed';
    // A failed live check is treated like a rejected attempt; an expired one simply didn't happen.
    const status = session.status === 'expired' ? 'error' : 'block';
    await record({ status, reason: status === 'error' ? 'token_request_failed' : reason }, status, reason);
    await notify(job.userId, status, reason, log);
    return { state: 'done', status, reason, message: messageFor(status, reason) };
  }

  // 2. NIN lookup + face match against the live selfie.
  if (!job.idNumberEncrypted) throw new Error('NIN missing on job');
  const nin = decryptField(job.idNumberEncrypted);
  const [user, bvn] = await Promise.all([
    prisma.user.findUnique({ where: { id: job.userId }, select: { firstName: true, lastName: true, dateOfBirth: true } }),
    prisma.bvnVerification.findFirst({
      where: { userId: job.userId, status: { in: ['verified', 'review'] } },
      orderBy: { createdAt: 'desc' },
      select: { bvnFullName: true, bvnDob: true },
    }),
  ]);
  const knownDob = bvn?.bvnDob ?? (user?.dateOfBirth ? user.dateOfBirth.toISOString().slice(0, 10) : null);

  let result;
  try {
    result = await verifyNinWithLiveness({
      nin,
      livenessSessionId: job.livenessSessionId,
      reference: bytidReference('l2', jobId),
      firstName: user?.firstName,
      lastName: user?.lastName,
      dob: knownDob,
    });
  } catch (error) {
    // Let the customer retry: put the job back so the next attempt (or webhook) can run it.
    await prisma.smileIdJob.update({ where: { id: jobId }, data: { submittedAt: null } });
    throw error;
  }

  // 3. Cross-checks: Bytid's own field matches (profile name, DOB) plus the BVN record's name.
  const d = result.data ?? {};
  const fm = result.field_matches ?? {};
  const nameMatched = fm.first_name === false || fm.last_name === false ? false : fm.first_name || fm.last_name ? true : null;
  const bvnNameMatched =
    result.status === 'verified' && bvn?.bvnFullName && (d.first_name || d.last_name)
      ? namesMatch({ firstName: d.first_name || '', lastName: d.last_name || '' }, { first_name: bvn.bvnFullName })
      : null;
  const dobMatched = fm.date_of_birth ?? null;
  const detailsMismatch = nameMatched === false || bvnNameMatched === false || dobMatched === false;
  const { status, reason } = decideLevel2(result, detailsMismatch);

  let idPhotoUrl: string | null = null;
  if (result.photo && status !== 'block') {
    try {
      idPhotoUrl = (await uploadPrivateFile(Buffer.from(result.photo.replace(/^data:[^,]+,/, ''), 'base64'), `kyc/${job.userId}`, {
        allowed: ['image'], maxBytes: 5 * 1024 * 1024, label: 'NIMC photo',
      })).stored;
    } catch (error: any) {
      log.warn({ error: error.message, jobId }, 'Could not store NIMC photo');
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.smileIdJob.update({
      where: { id: jobId },
      data: {
        status,
        reason: status === 'error' ? 'token_request_failed' : reason,
        smileJobId: result.id, // Bytid verification id
        nimcFullName: d.full_name || [d.first_name, d.middle_name, d.last_name].filter(Boolean).join(' ') || null,
        nimcDob: normalizeDob(d.date_of_birth),
        nameMatched,
        bvnNameMatched,
        dobMatched,
        faceConfidence: result.face_match?.score ?? null,
        idPhotoUrl,
        idNumberEncrypted: null,
        completedAt: new Date(),
      },
    });
    if (status === 'clear') {
      const nimcDob = normalizeDob(d.date_of_birth);
      await tx.user.update({
        where: { id: job.userId },
        data: {
          ninNumber: encryptField(nin), ninVerified: true, ninVerifiedAt: new Date(),
          ...(nimcDob && !user?.dateOfBirth ? { dateOfBirth: new Date(`${nimcDob}T00:00:00Z`) } : {}),
        },
      });
    }
    await tx.auditLog.create({
      data: {
        userId: job.userId,
        action: `bytid_level2_${status}`,
        resource: 'smile_id_job',
        resourceId: jobId,
        details:
          `Bytid live selfie (score ${session.score ?? '?'}) + NIN face match (NIN ending ${job.idNumberLast4}): ${status}` +
          `${reason ? ` — ${reason}` : ''}${result.face_match?.score != null ? `, face score ${result.face_match.score}` : ''}.`,
      },
    });
  });

  await notify(job.userId, status, reason, log);
  log.info({ jobId, status, reason, faceScore: result.face_match?.score, livenessScore: session.score }, 'Bytid Level 2 finished');
  return { state: 'done', status, reason, message: messageFor(status, reason) };
}

async function notify(userId: string, status: string, reason: string | null, log: Logger) {
  if (status === 'error' && reason !== 'registry_unavailable') return;
  await enqueueNotification({
    userId,
    type: `smile_id_${status === 'error' ? 'error' : status}`,
    title: status === 'clear' ? 'Identity verified' : 'Identity verification update',
    message: messageFor(status, reason),
    channels: ['push'],
  }).catch((err) => log.error({ error: err.message }, 'Failed to queue Level 2 notice'));
}
