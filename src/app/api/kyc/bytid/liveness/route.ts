import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { getKycProgress, stageBlockedReason } from '@/lib/kyc-levels';
import { decryptField, encryptField } from '@/lib/field-encryption';
import { bytidReference, createLivenessSession, BytidError } from '@/lib/bytid';
import { bytidLevel2Enabled, finishBytidLevel2, LEVEL2_CHECKS_PER_DAY } from '@/lib/bytid-level2';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const startSchema = z.object({
  // Optional: the NIN saved (and verified) at Level 1 is used when it isn't sent.
  nin: z.string().trim().regex(/^\d{11}$/, 'Enter your 11-digit NIN.').optional(),
  consent: z.literal(true, { message: 'Please agree to the NIN and face check.' }),
  /** 'app': come back to the mobile app (dandoev://kyc-selfie-done) instead of the website. */
  returnTo: z.enum(['web', 'app']).optional(),
});

type StartContext = ApiContext & { validatedBody: z.infer<typeof startSchema> };

/** GET /api/kyc/bytid/liveness — is the Bytid live selfie check available? */
export const GET = withAuth(async () => {
  return NextResponse.json({ success: true, data: { enabled: await bytidLevel2Enabled() } });
});

/**
 * POST /api/kyc/bytid/liveness  { nin?, consent: true, returnTo? }
 * Starts Level 2: returns the Bytid page where the customer does the live selfie.
 * In the app the selfie comes first; the NIN is sent next to /liveness/nin and the face match
 * runs then, against this selfie (Bytid keeps it for 30 minutes).
 */
export const POST = withAuth(
  withValidation(startSchema, async (_req: NextRequest, ctx: StartContext) => {
    const userId = ctx.user.sub;
    let nin = ctx.validatedBody.nin;
    if (!nin) {
      const saved = await prisma.user.findUnique({ where: { id: userId }, select: { ninNumber: true } });
      try { nin = saved?.ninNumber ? decryptField(saved.ninNumber) : undefined; } catch { nin = undefined; }
      if (nin && !/^\d{11}$/.test(nin)) nin = undefined;
      // No NIN yet is fine: in the app the selfie comes first and the NIN is sent next (POST /liveness/nin).
    }
    const log = logger.child({ requestId: ctx.requestId, route: 'kyc/bytid/liveness', userId });

    if (!(await bytidLevel2Enabled())) {
      return NextResponse.json({ error: 'The live selfie check is not available right now. Please upload your ID and selfie instead.' }, { status: 503 });
    }

    const progress = await getKycProgress(userId);
    const blocked = stageBlockedReason(progress, 'level2');
    if (blocked) return NextResponse.json({ error: blocked, code: 'STAGE_LOCKED' }, { status: 412 });
    if (progress.level2.state === 'verified') return NextResponse.json({ error: 'Level 2 is already verified.' }, { status: 409 });
    if (progress.level2.state === 'pending' && progress.level2.method !== 'manual') {
      return NextResponse.json({ error: 'Your last face check is being reviewed by our team.' }, { status: 409 });
    }

    const rl = await checkRateLimit(`bytid-level2:${userId}`, { maxRequests: LEVEL2_CHECKS_PER_DAY, windowSeconds: 86_400 });
    if (!rl.allowed) return rateLimitResponse(rl);

    // Any earlier unfinished session is abandoned.
    await prisma.smileIdJob.updateMany({
      where: { userId, provider: 'bytid', status: 'initiated' },
      data: { status: 'error', reason: 'token_request_failed', idNumberEncrypted: null, completedAt: new Date() },
    });

    const job = await prisma.smileIdJob.create({
      data: { userId, provider: 'bytid', idType: 'NIN_V2', idNumberLast4: nin ? nin.slice(-4) : '', idNumberEncrypted: nin ? encryptField(nin) : null },
    });

    try {
      const appUrl = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
      const back = ctx.validatedBody.returnTo === 'app' ? `${appUrl}/app-return?to=kyc-selfie-done` : `${appUrl}/bnpl/kyc?selfie=done`;
      const session = await createLivenessSession(bytidReference('l2', job.id), back);
      if (!session.url) throw new BytidError('Bytid did not return a liveness link', 502);
      await prisma.smileIdJob.update({ where: { id: job.id }, data: { livenessSessionId: session.id } });

      log.info({ jobId: job.id }, 'Bytid liveness session started');
      return NextResponse.json({ success: true, data: { jobId: job.id, url: session.url, expiresAt: session.expires_at ?? null } });
    } catch (error: any) {
      await prisma.smileIdJob.update({
        where: { id: job.id },
        data: { status: 'error', reason: 'token_request_failed', idNumberEncrypted: null, completedAt: new Date() },
      });
      log.error({ error: error.message, code: error instanceof BytidError ? error.code : undefined }, 'Bytid liveness session failed');
      return NextResponse.json({ error: 'We could not start the live selfie check. Please try again.' }, { status: 502 });
    }
  })
);

/**
 * PATCH /api/kyc/bytid/liveness
 * Called when the customer comes back from Bytid's page. Finishes their latest check
 * (result read from Bytid, not from the browser). Returns { state: 'pending' } if they
 * haven't finished yet.
 */
export const PATCH = withAuth(async (_req: NextRequest, ctx: ApiContext) => {
  const userId = ctx.user.sub;
  const log = logger.child({ requestId: ctx.requestId, route: 'kyc/bytid/liveness', userId });

  const job = await prisma.smileIdJob.findFirst({
    where: { userId, provider: 'bytid', livenessSessionId: { not: null } },
    orderBy: { createdAt: 'desc' },
    select: { id: true },
  });
  if (!job) return NextResponse.json({ error: 'No live selfie check found. Please start again.' }, { status: 404 });

  try {
    const outcome = await finishBytidLevel2(job.id, log);
    return NextResponse.json({ success: true, data: outcome });
  } catch (error: any) {
    log.error({ error: error.message, code: error instanceof BytidError ? error.code : undefined }, 'Bytid Level 2 finish failed');
    return NextResponse.json({ error: 'We could not finish the check just now. Please try again in a minute.' }, { status: 502 });
  }
});
