import { NextRequest, NextResponse } from 'next/server';
import { verifySmileWebhookSignature, type SmileBiometricKycWebhook } from '@/lib/smileid';
import { namesMatch, normalizeDob } from '@/lib/bvn-matching';
import { encryptField } from '@/lib/field-encryption';
import { uploadPrivateFile } from '@/lib/storage';
import { enqueueNotification } from '@/lib/queue';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/**
 * POST /api/webhooks/smileid
 * Receives Biometric KYC results. Smile retries up to 3 times if we don't reply 2xx within 35s,
 * so this handler is idempotent and replies quickly.
 */
export async function POST(req: NextRequest) {
  const log = logger.child({ route: 'webhooks/smileid' });

  const signature = req.headers.get('response-signature');
  const timestamp = req.headers.get('response-timestamp');
  if (!(await verifySmileWebhookSignature(signature, timestamp))) {
    log.warn('Rejected Smile ID webhook with invalid signature');
    return NextResponse.json({ error: 'Invalid signature' }, { status: 401 });
  }

  let event: SmileBiometricKycWebhook;
  try {
    event = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const jobId = event.partner_params?.job_id;
  if (!jobId || (event.product && event.product !== 'biometric_kyc')) {
    log.info({ product: event.product }, 'Ignoring Smile ID webhook we did not start');
    return NextResponse.json({ received: true });
  }

  const job = await prisma.smileIdJob.findUnique({ where: { id: jobId } });
  if (!job) {
    log.warn({ jobId }, 'Smile ID webhook for unknown job');
    return NextResponse.json({ received: true });
  }
  if (job.status !== 'initiated') {
    return NextResponse.json({ received: true }); // already processed (retry)
  }
  if (event.partner_params?.user_id && event.partner_params.user_id !== job.userId) {
    log.error({ jobId }, 'Smile ID webhook user does not match the job');
    return NextResponse.json({ received: true });
  }

  try {
    const [user, bvn] = await Promise.all([
      prisma.user.findUnique({ where: { id: job.userId }, select: { firstName: true, lastName: true, dateOfBirth: true } }),
      prisma.bvnVerification.findFirst({
        where: { userId: job.userId, status: { in: ['verified', 'review'] } },
        orderBy: { createdAt: 'desc' },
        select: { bvnFullName: true, bvnDob: true },
      }),
    ]);

    const f = event.id_fields ?? {};
    const nimcFullName = f.full_name || [f.first_name, f.other_names, f.last_name].filter(Boolean).join(' ') || null;
    const nimcDob = normalizeDob(f.date_of_birth);
    const nimcName = { first_name: f.first_name, middle_name: f.other_names, last_name: f.last_name };

    // Cross-checks on top of Smile's own decision (null = nothing to compare).
    const nameMatched = user && (f.first_name || f.last_name) ? namesMatch(user, nimcName) : null;
    const bvnNameMatched =
      bvn?.bvnFullName && (f.first_name || f.last_name)
        ? namesMatch({ firstName: f.first_name || '', lastName: f.last_name || '' }, { first_name: bvn.bvnFullName })
        : null;
    const knownDob = bvn?.bvnDob ?? (user?.dateOfBirth ? user.dateOfBirth.toISOString().slice(0, 10) : null);
    const dobMatched = nimcDob && knownDob ? nimcDob === knownDob : null;

    const smileStatus = event.status ?? 'error';
    const mismatch = nameMatched === false || bvnNameMatched === false || dobMatched === false;
    // A clean Smile result with a name or date-of-birth mismatch goes to a person.
    const status = smileStatus === 'clear' && mismatch ? 'attention' : smileStatus;
    const reason = smileStatus === 'clear' && mismatch ? 'details_mismatch' : event.reason ?? null;

    await prisma.$transaction(async (tx) => {
      await tx.smileIdJob.update({
        where: { id: job.id },
        data: {
          status,
          reason,
          smileJobId: event.job_id ?? null,
          nimcFullName,
          nimcDob,
          nameMatched,
          bvnNameMatched,
          dobMatched,
          completedAt: event.completed_at ? new Date(event.completed_at) : new Date(),
        },
      });

      // Keep the verified NIN (encrypted). A vNIN is a temporary token, not the NIN itself.
      if (status === 'clear' && job.idType !== 'V_NIN' && f.id_number && /^\d{11}$/.test(f.id_number)) {
        await tx.user.update({ where: { id: job.userId }, data: { ninNumber: encryptField(f.id_number) } });
      }

      await tx.auditLog.create({
        data: {
          userId: job.userId,
          action: `smile_id_${status}`,
          resource: 'smile_id_job',
          resourceId: job.id,
          details: `Smile ID Biometric KYC (${job.idType} ending ${job.idNumberLast4}): ${status}${reason ? ` — ${reason}` : ''}.`,
        },
      });
    });

    // Keep a private copy of the verified selfie so staff can compare it with rider screenshots.
    const selfieLink = event.image_links?.selfie_image;
    if (selfieLink && (status === 'clear' || status === 'attention')) {
      try {
        const res = await fetch(selfieLink, { signal: AbortSignal.timeout(15_000) });
        if (res.ok) {
          const file = await uploadPrivateFile(Buffer.from(await res.arrayBuffer()), `kyc/${job.userId}`, {
            allowed: ['image'], maxBytes: 8 * 1024 * 1024, label: 'Selfie',
          });
          await prisma.kycDocument.create({
            data: {
              userId: job.userId,
              type: 'selfie',
              fileUrl: file.stored,
              fileName: 'smile-id-selfie.jpg',
              verificationStatus: status === 'clear' ? 'verified' : 'pending',
              verifiedBy: status === 'clear' ? 'smile-id' : null,
              verifiedAt: status === 'clear' ? new Date() : null,
            },
          });
        }
      } catch (error: any) {
        log.warn({ error: error.message, jobId }, 'Could not store Smile ID selfie');
      }
    }

    const message =
      status === 'clear'
        ? 'Your NIN and face verification is complete. You can continue your application.'
        : status === 'attention'
          ? 'Thanks — our team is reviewing your face verification. This usually takes less than a day.'
          : status === 'block'
            ? 'We could not verify your NIN and selfie. Please check your NIN and try again in good light, or upload your ID instead.'
            : 'Something went wrong with your face verification. Please try again.';

    await enqueueNotification({
      userId: job.userId,
      type: `smile_id_${status}`,
      title: status === 'clear' ? 'Identity verified' : 'Identity verification update',
      message,
      channels: ['push'],
    }).catch((err) => log.error({ error: err.message }, 'Failed to queue Smile ID notice'));

    log.info({ jobId, status, reason }, 'Smile ID result processed');
    return NextResponse.json({ received: true });
  } catch (error: any) {
    log.error({ error: error.message, jobId }, 'Failed to process Smile ID webhook');
    // 500 lets Smile retry.
    return NextResponse.json({ error: 'Processing failed' }, { status: 500 });
  }
}
