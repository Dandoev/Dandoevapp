import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { getKycProgress } from '@/lib/kyc-levels';
import { decryptField, encryptField } from '@/lib/field-encryption';
import { identityTakenByOther, IdentityInUseError, ninHashField } from '@/lib/identity-uniqueness';
import { namesMatch, normalizeDob } from '@/lib/bvn-matching';
import { uploadFile } from '@/lib/storage';
import { enqueueNotification } from '@/lib/queue';
import {
  checkLiveness, decideDojah, dojahConfig, DojahError, dojahRefusalReason, stripDataUri, verifyNinSelfie,
  type DojahLiveness, type DojahNinSelfie,
} from '@/lib/dojah';
import { setProfilePhotoFromSelfie } from '@/lib/profile-photo';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/** Dojah bills each check, so riders get a few a day (like the Mono face check). */
export const DOJAH_CHECKS_PER_DAY = 5;
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

const schema = z.object({
  nin: z.string().trim().regex(/^\d{11}$/, 'Enter your 11-digit NIN.').optional(),
  consent: z.literal(true, { message: 'Please agree to verify your NIN and selfie.' }),
  image: z.string().min(1000, 'Take a selfie first.'),
});
type Ctx = ApiContext & { validatedBody: z.infer<typeof schema> };

const MESSAGES: Record<string, string> = {
  clear: 'Your NIN and selfie are verified.',
  attention: 'Thanks — our team is reviewing your face check. This usually takes less than a day.',
  nin_not_found: 'We could not find that NIN with NIMC. Please check the 11 digits and try again.',
  face_not_matched: 'Your selfie did not match your NIMC photo. Please try again in good light, facing the camera.',
  liveness_failed: 'We could not confirm a live selfie. Take it yourself, in good light, not a photo of a photo or a screen.',
  no_face: 'We could not see your face clearly. Please try again in good light, facing the camera.',
  multiple_faces: 'More than one face was in the photo. Please take the selfie alone.',
  check_failed: 'We could not finish your face check. Please try again.',
  provider_unavailable: 'The face check is not available right now. Please try again in a little while.',
};
const messageFor = (status: string, reason: string | null) =>
  status === 'clear' || status === 'attention' ? MESSAGES[status] : MESSAGES[reason ?? ''] ?? MESSAGES.check_failed;

/** GET /api/kyc/dojah/selfie — whether Dojah runs the selfie + NIN check now. */
export const GET = withAuth(async () => {
  return NextResponse.json({ success: true, data: { enabled: Boolean(await dojahConfig()) } });
});

/**
 * POST /api/kyc/dojah/selfie  { nin?, consent: true, image: base64 selfie }
 * Matches the selfie to the NIN's NIMC photo and checks it is a live person, with Dojah.
 * Answers straight away: { state: 'done', status: clear | attention | block | error, message }.
 */
export const POST = withAuth(
  withValidation(schema, async (_req: NextRequest, ctx: Ctx) => {
    const userId = ctx.user.sub;
    const log = logger.child({ requestId: ctx.requestId, route: 'kyc/dojah/selfie', userId });

    const cfg = await dojahConfig();
    if (!cfg) return NextResponse.json({ error: 'Dojah is not set up. Please update the app and try again.' }, { status: 503 });

    const progress = await getKycProgress(userId);
    if (progress.level2.state === 'verified') {
      return NextResponse.json({ error: 'Your selfie and NIN are already verified.' }, { status: 409 });
    }
    if (progress.level2.state === 'pending' && progress.level2.method !== 'manual') {
      return NextResponse.json({ error: 'Your last face check is being reviewed by our team.' }, { status: 409 });
    }

    const image = stripDataUri(ctx.validatedBody.image);
    const buffer = Buffer.from(image, 'base64');
    if (buffer.length < 1000 || buffer.length > MAX_IMAGE_BYTES) {
      return NextResponse.json({ error: 'That photo could not be used. Please take the selfie again.' }, { status: 400 });
    }

    const dayAgo = new Date(Date.now() - 86_400_000);
    const done = await prisma.smileIdJob.findMany({
      where: { userId, provider: 'dojah', createdAt: { gte: dayAgo }, NOT: { reason: 'provider_unavailable' } },
      orderBy: { createdAt: 'asc' }, select: { createdAt: true },
    });
    if (done.length >= DOJAH_CHECKS_PER_DAY) {
      const again = new Date(done[0].createdAt.getTime() + 86_400_000);
      const when = again.toLocaleString('en-NG', { timeZone: 'Africa/Lagos', weekday: 'short', hour: 'numeric', minute: '2-digit' });
      return NextResponse.json({
        error: `You've tried the face check ${DOJAH_CHECKS_PER_DAY} times today. You can try again from ${when}, or upload a selfie photo instead.`,
        code: 'FACE_CHECK_LIMIT', retryAt: again.toISOString(),
      }, { status: 429 });
    }
    const rl = await checkRateLimit(`dojah-selfie:${userId}`, { maxRequests: 30, windowSeconds: 86_400 });
    if (!rl.allowed) return rateLimitResponse(rl);

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { firstName: true, lastName: true, dateOfBirth: true, ninNumber: true },
    });
    if (!user) return NextResponse.json({ error: 'Account not found.' }, { status: 404 });

    let nin = ctx.validatedBody.nin;
    if (!nin && user.ninNumber) {
      try {
        const dec = decryptField(user.ninNumber);
        if (/^\d{11}$/.test(dec)) nin = dec;
      } catch {
        nin = undefined;
      }
    }
    if (!nin) return NextResponse.json({ error: 'Enter your 11-digit NIN first.' }, { status: 400 });
    // One person, one account: refuse before a (billed) Dojah check.
    if (await identityTakenByOther(userId, 'nin', nin)) {
      return NextResponse.json({ error: new IdentityInUseError('nin').message, code: 'NIN_IN_USE' }, { status: 409 });
    }

    // Close out any earlier unfinished Mono session: Dojah does the step now.
    await prisma.smileIdJob.updateMany({
      where: { userId, provider: 'mono', status: 'initiated' },
      data: { status: 'error', reason: 'cancelled', idNumberEncrypted: null, completedAt: new Date() },
    });
    const job = await prisma.smileIdJob.create({
      data: { userId, provider: 'dojah', idType: 'NIN_V2', idNumberLast4: nin.slice(-4), submittedAt: new Date(), faceThreshold: cfg.threshold },
    });

    // Both checks at once. The face match decides; liveness failing to run only sends it to staff.
    const [matchRes, liveRes] = await Promise.allSettled([verifyNinSelfie(cfg, nin, image), checkLiveness(cfg, image)]);
    const match: DojahNinSelfie | null = matchRes.status === 'fulfilled' ? matchRes.value : null;
    const liveness: DojahLiveness | null = liveRes.status === 'fulfilled' ? liveRes.value : null;

    // Dojah couldn't run the face match (down, wallet empty, our keys wrong): not the rider's fault.
    if (!match) {
      const err = (matchRes as PromiseRejectedResult).reason;
      const status = err instanceof DojahError ? err.status : 502;
      const providerProblem = status >= 500 || status === 401 || status === 402 || status === 403 || status === 429;
      const reason = providerProblem ? 'provider_unavailable' : err instanceof DojahError ? dojahRefusalReason(err) : 'check_failed';
      await prisma.smileIdJob.update({
        where: { id: job.id },
        data: { status: providerProblem ? 'error' : 'block', reason, completedAt: new Date() },
      });
      await prisma.auditLog.create({
        data: { userId, action: 'dojah_selfie_failed', resource: 'smile_id_job', resourceId: job.id, details: `Dojah: ${String(err?.message ?? err).slice(0, 400)}` },
      }).catch(() => null);
      log.warn({ status, error: err?.message, reason }, 'Dojah face match did not run');
      if (status === 402) {
        const { alertFinance } = await import('@/lib/paystack-balance');
        await alertFinance('dojah_wallet_empty', 'Dojah wallet is empty',
          'Riders can’t complete the selfie + NIN check: Dojah says the wallet has no balance. Top it up on the Dojah dashboard.', 'integrations').catch(() => null);
      }
      return NextResponse.json({
        success: true,
        data: { state: 'done', status: providerProblem ? 'error' : 'block', reason, message: messageFor('block', reason) },
      });
    }

    const firstName = match.firstname ?? match.first_name;
    const lastName = match.surname ?? match.last_name;
    const middleName = match.middlename ?? match.middle_name;
    const fullName = [firstName, middleName, lastName].filter(Boolean).join(' ').trim() || null;
    const nimcDob = normalizeDob(match.birthdate ?? match.date_of_birth ?? null);
    const nameMatched = firstName || lastName
      ? namesMatch({ firstName: user.firstName, lastName: user.lastName }, { first_name: firstName, middle_name: middleName, last_name: lastName })
      : null;
    const profileDob = user.dateOfBirth ? user.dateOfBirth.toISOString().slice(0, 10) : null;
    const dobMatched = nimcDob && profileDob ? nimcDob === profileDob : null;
    const decision = decideDojah({ match, liveness, nameMatched });

    // Keep the selfie (and NIMC's photo, if Dojah sent one) for staff to compare.
    let selfieUrl: string | null = null;
    let nimcPhotoUrl: string | null = null;
    try {
      selfieUrl = (await uploadFile(buffer, 'kyc-documents', `${userId}_selfie_dojah_${Date.now()}`)).url;
      if (match.photo) {
        nimcPhotoUrl = (await uploadFile(Buffer.from(stripDataUri(match.photo), 'base64'), 'kyc-documents', `${userId}_nimc_${Date.now()}`)).url;
      }
    } catch (error) {
      log.warn({ error: (error as Error).message }, 'Could not store the Dojah selfie for staff');
    }

    await prisma.$transaction(async (tx) => {
      await tx.smileIdJob.update({
        where: { id: job.id },
        data: {
          status: decision.status,
          reason: decision.reason,
          faceConfidence: match.selfie_verification?.confidence_value ?? null,
          livenessPassed: liveness?.liveness?.liveness_check ?? null,
          livenessScore: liveness?.liveness?.liveness_probability ?? null,
          idPhotoUrl: nimcPhotoUrl,
          nimcFullName: fullName,
          nimcDob,
          nameMatched,
          dobMatched,
          completedAt: new Date(),
        },
      });
      // Staff see the latest selfie next to the NIMC photo. Its state follows the check, so a
      // failed check doesn't look like a selfie waiting for manual review.
      if (selfieUrl) {
        await tx.kycDocument.create({
          data: {
            userId, type: 'selfie', fileUrl: selfieUrl, fileName: `selfie_dojah_${job.id}`,
            verificationStatus: decision.status === 'clear' ? 'verified' : decision.status === 'block' ? 'rejected' : 'pending',
            ...(decision.status === 'block' ? { rejectionReason: messageFor('block', decision.reason) } : {}),
          },
        });
      }
      if (decision.status === 'clear') {
        await tx.user.update({
          where: { id: userId },
          data: { ninVerified: true, ninVerifiedAt: new Date(), ninNumber: encryptField(nin), ...ninHashField(nin) },
        });
      }
      await tx.auditLog.create({
        data: {
          userId, action: `dojah_selfie_${decision.status}`, resource: 'smile_id_job', resourceId: job.id,
          details: `Dojah selfie + NIN check (NIN ending ${nin.slice(-4)}): ${decision.status}${decision.reason ? ` — ${decision.reason}` : ''}. `
            + `Face match ${match.selfie_verification?.confidence_value ?? '?'} (pass mark ${cfg.threshold}); `
            + `liveness ${liveness?.liveness ? `${liveness.liveness.liveness_check ? 'passed' : 'failed'} (${liveness.liveness.liveness_probability ?? '?'})` : 'not checked'}.`,
        },
      });
    });

    if (decision.status === 'clear') await setProfilePhotoFromSelfie(userId, buffer);

    await enqueueNotification({
      userId, type: `dojah_selfie_${decision.status}`, title: 'Identity verification update',
      message: messageFor(decision.status, decision.reason), channels: ['push'],
    }).catch(() => null);

    log.info({ jobId: job.id, ...decision }, 'Dojah selfie + NIN check done');
    return NextResponse.json({
      success: true,
      data: { state: 'done', status: decision.status, reason: decision.reason, message: messageFor(decision.status, decision.reason) },
    });
  })
);
