import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { getKycProgress } from '@/lib/kyc-levels';
import { decryptField, encryptField } from '@/lib/field-encryption';
import { initiateMonoProve, MonoLookupError } from '@/lib/mono';
import { finishMonoProveJob, monoKycEnabled, monoReference, MONO_LIVENESS_CHECKS_PER_DAY } from '@/lib/mono-kyc';
import prisma from '@/lib/prisma';
import { identityTakenByOther, IdentityInUseError } from '@/lib/identity-uniqueness';
import logger from '@/lib/logger';
import { dojahEnabled } from '@/lib/dojah';

const startSchema = z.object({
  nin: z.string().trim().regex(/^\d{11}$/, 'Enter your 11-digit NIN.').optional(),
  consent: z.literal(true, { message: 'Please agree to verify your NIN and live selfie with Mono.' }),
  returnTo: z.enum(['web', 'app']).optional(),
});

type StartContext = ApiContext & { validatedBody: z.infer<typeof startSchema> };

/**
 * GET /api/kyc/mono/liveness — whether the selfie + NIN check is on, and who runs it:
 * Dojah once its keys are saved in Admin → Integrations, otherwise Mono Prove.
 */
export const GET = withAuth(async () => {
  if (await dojahEnabled()) return NextResponse.json({ success: true, data: { enabled: true, provider: 'dojah' } });
  const mono = await monoKycEnabled();
  return NextResponse.json({ success: true, data: { enabled: mono, provider: mono ? 'mono' : null } });
});

/**
 * POST /api/kyc/mono/liveness  { nin?, consent: true, returnTo? }
 * Starts a Mono Prove session (live selfie liveness + NIN check).
 */
export const POST = withAuth(
  withValidation(startSchema, async (_req: NextRequest, ctx: StartContext) => {
    const userId = ctx.user.sub;
    const log = logger.child({ requestId: ctx.requestId, route: 'kyc/mono/liveness', userId });

    // Dojah runs the check now (older app versions still call this): ask them to update.
    if (await dojahEnabled()) {
      return NextResponse.json(
        { error: 'Please update the DandoEV app to do your face check, or upload a selfie photo instead.', code: 'USE_DOJAH' },
        { status: 409 }
      );
    }

    if (!(await monoKycEnabled())) {
      return NextResponse.json(
        { error: 'Mono verification is not configured right now. Please upload your ID and selfie instead.' },
        { status: 503 }
      );
    }

    const progress = await getKycProgress(userId);
    if (progress.level2.state === 'verified') {
      return NextResponse.json({ error: 'Your selfie and NIN are already verified.' }, { status: 409 });
    }
    if (progress.level2.state === 'pending' && progress.level2.method !== 'manual') {
      return NextResponse.json({ error: 'Your last face check is being reviewed by our team.' }, { status: 409 });
    }

    // Mono bills each face check, so riders get a few a day. Only sessions Mono actually
    // opened count: an attempt Mono refused to start (token_request_failed) costs nothing.
    const dayAgo = new Date(Date.now() - 86_400_000);
    const started = await prisma.smileIdJob.findMany({
      where: { userId, provider: 'mono', createdAt: { gte: dayAgo }, OR: [{ reason: null }, { reason: { not: 'token_request_failed' } }] },
      orderBy: { createdAt: 'asc' }, select: { createdAt: true },
    });
    if (started.length >= MONO_LIVENESS_CHECKS_PER_DAY) {
      const again = new Date(started[0].createdAt.getTime() + 86_400_000);
      const when = again.toLocaleString('en-NG', { timeZone: 'Africa/Lagos', weekday: 'short', hour: 'numeric', minute: '2-digit' });
      return NextResponse.json({
        error: `You've started the live face check ${MONO_LIVENESS_CHECKS_PER_DAY} times today. You can try again from ${when}, or upload a selfie photo instead.`,
        code: 'FACE_CHECK_LIMIT', retryAt: again.toISOString(),
      }, { status: 429 });
    }
    // A looser guard against anyone hammering the endpoint.
    const rl = await checkRateLimit(`mono-liveness-start:${userId}`, { maxRequests: 30, windowSeconds: 86_400 });
    if (!rl.allowed) return rateLimitResponse(rl);

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { firstName: true, lastName: true, email: true, phone: true, address: true, city: true, state: true, ninNumber: true },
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
    if (!nin) {
      return NextResponse.json({ error: 'Enter your 11-digit NIN before starting the live selfie.' }, { status: 400 });
    }
    // Mono needs a phone number to start the check.
    if (!user.phone?.trim()) {
      return NextResponse.json({ error: 'Add your phone number to your profile first: Mono needs it to start the face check.', code: 'PHONE_REQUIRED' }, { status: 400 });
    }
    // One person, one account: refuse before a (billed) Mono check.
    if (await identityTakenByOther(userId, 'nin', nin)) {
      return NextResponse.json({ error: new IdentityInUseError('nin').message, code: 'NIN_IN_USE' }, { status: 409 });
    }

    // Close out any earlier incomplete session.
    await prisma.smileIdJob.updateMany({
      where: { userId, provider: 'mono', status: 'initiated' },
      data: { status: 'error', reason: 'cancelled', idNumberEncrypted: null, completedAt: new Date() },
    });

    const job = await prisma.smileIdJob.create({
      data: {
        userId,
        provider: 'mono',
        idType: 'NIN_V2',
        idNumberLast4: nin.slice(-4),
        idNumberEncrypted: encryptField(nin),
      },
    });

    const ref = monoReference('l2', job.id);
    try {
      const appUrl = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
      const back =
        ctx.validatedBody.returnTo === 'app'
          ? `${appUrl}/app-return?to=kyc-selfie-done`
          : `${appUrl}/dashboard`;

      const session = await initiateMonoProve({
        customer: {
          name: `${user.firstName} ${user.lastName}`.trim() || 'DandoEV Customer',
          email: user.email,
          phone: user.phone.trim(),
          ...(user.address ? { address: [user.address, user.city, user.state].filter(Boolean).join(', ') } : {}),
          identity: { type: 'nin', number: nin },
        },
        reference: ref,
        redirectUrl: back,
        kycLevel: 'custom',
        identities: ['nin'],
        bankAccounts: false,
      });

      if (!session.mono_url) {
        throw new MonoLookupError('Mono did not return a verification URL', 502);
      }

      await prisma.smileIdJob.update({
        where: { id: job.id },
        data: {
          smileJobId: ref,
          livenessSessionId: session.id || ref,
        },
      });

      log.info({ jobId: job.id, ref }, 'Mono Prove session started');
      return NextResponse.json({
        success: true,
        data: { jobId: job.id, url: session.mono_url, reference: ref },
      });
    } catch (error: any) {
      await prisma.smileIdJob.update({
        where: { id: job.id },
        data: { status: 'error', reason: 'token_request_failed', idNumberEncrypted: null, completedAt: new Date() },
      });
      log.error({ error: error.message }, 'Mono Prove start failed');
      // Keep Mono's reason where staff can read it (the job only says token_request_failed).
      await prisma.auditLog.create({
        data: { userId, action: 'mono_prove_start_failed', resource: 'smile_id_job', resourceId: job.id, details: String(error.message).slice(0, 500) },
      }).catch(() => null);
      const status = error instanceof MonoLookupError && error.status === 503 ? 503 : 502;
      return NextResponse.json({ error: error.message || 'Could not start Mono live selfie check. Please try again.' }, { status });
    }
  })
);

/**
 * PATCH /api/kyc/mono/liveness
 * Fetches the latest Mono Prove status for the user's most recent check and settles it.
 */
export const PATCH = withAuth(async (_req: NextRequest, ctx: ApiContext) => {
  const userId = ctx.user.sub;
  const log = logger.child({ requestId: ctx.requestId, route: 'kyc/mono/liveness', userId });

  const job = await prisma.smileIdJob.findFirst({
    where: { userId, provider: 'mono' },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  });
  if (!job) {
    return NextResponse.json({ error: 'No Mono live selfie check found. Please start again.' }, { status: 404 });
  }

  try {
    const outcome = await finishMonoProveJob(job.id, log);
    return NextResponse.json({ success: true, data: outcome });
  } catch (error: any) {
    log.error({ error: error.message }, 'Mono Prove finish failed');
    return NextResponse.json({ error: 'We could not finish your Mono check just now. Please try again.' }, { status: 502 });
  }
});
