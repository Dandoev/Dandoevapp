import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { getKycProgress, stageBlockedReason } from '@/lib/kyc-levels';
import { createBiometricKycToken, smileConfig, SmileIdError, SMILE_ID_TYPES, type SmileIdType } from '@/lib/smileid';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/** Verifications a customer may start per day (each one is billed by Smile ID). */
const SESSIONS_PER_DAY = 4;

const sessionSchema = z
  .object({
    idType: z.enum(['NIN_V2', 'V_NIN', 'NIN_SLIP']),
    idNumber: z.string().trim(),
  })
  .refine((d) => SMILE_ID_TYPES[d.idType as SmileIdType].pattern.test(d.idNumber), {
    message: 'Check the number: NIN and NIN slip are 11 digits; vNIN is 16 letters and numbers.',
    path: ['idNumber'],
  });

type Context = ApiContext & { validatedBody: z.infer<typeof sessionSchema> };

/**
 * GET /api/kyc/smile/session — is Smile ID available? (Screens fall back to manual upload when not.)
 */
export const GET = withAuth(async () => {
  const cfg = await smileConfig();
  return NextResponse.json({ success: true, data: { enabled: cfg.enabled && !!cfg.callbackUrl, environment: cfg.environment } });
});

/**
 * PATCH /api/kyc/smile/session  { jobId }
 * Called when the customer finishes the selfie in the Web SDK. The verdict still
 * comes from the webhook; this only records that the job was submitted.
 */
export const PATCH = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const body = await req.json().catch(() => ({}));
  const jobId = typeof body?.jobId === 'string' ? body.jobId : '';
  const { count } = await prisma.smileIdJob.updateMany({
    where: { id: jobId, userId: ctx.user.sub, status: 'initiated', submittedAt: null },
    data: { submittedAt: new Date() },
  });
  return NextResponse.json({ success: true, data: { updated: count > 0 } });
});

/**
 * POST /api/kyc/smile/session  { idType, idNumber }
 * Starts a Biometric KYC check and returns what the hosted Web SDK needs.
 */
export const POST = withAuth(
  withValidation(sessionSchema, async (req: NextRequest, ctx: Context) => {
    const userId = ctx.user.sub;
    const { idType, idNumber } = ctx.validatedBody;
    const log = logger.child({ requestId: ctx.requestId, route: 'kyc/smile/session', userId });
    const cfg = await smileConfig();

    if (!cfg.enabled || !cfg.callbackUrl) {
      return NextResponse.json({ error: 'Automatic NIN and face verification is not available right now. Please upload your ID and selfie instead.' }, { status: 503 });
    }

    // Level 2 opens after rider verification and Level 1 (BVN).
    const progress = await getKycProgress(userId);
    const blocked = stageBlockedReason(progress, 'level2');
    if (blocked) return NextResponse.json({ error: blocked, code: 'STAGE_LOCKED' }, { status: 412 });
    if (progress.level2.state === 'verified') {
      return NextResponse.json({ error: 'Level 2 is already verified.' }, { status: 409 });
    }

    const rl = await checkRateLimit(`smile-session:${userId}`, { maxRequests: SESSIONS_PER_DAY, windowSeconds: 86_400 });
    if (!rl.allowed) return rateLimitResponse(rl);

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { firstName: true, lastName: true, email: true, phone: true },
    });
    if (!user) return NextResponse.json({ error: 'Account profile not found' }, { status: 404 });

    const appUrl = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
    const job = await prisma.smileIdJob.create({
      data: { userId, idType, idNumberLast4: idNumber.slice(-4) },
    });

    try {
      const phone = user.phone?.replace(/\D/g, '');
      const token = await createBiometricKycToken({
        userId,
        jobId: job.id,
        idType: idType as SmileIdType,
        idNumber,
        givenNames: user.firstName,
        lastName: user.lastName,
        email: user.email,
        phoneNumber: phone ? (phone.startsWith('234') ? `+${phone}` : phone.startsWith('0') ? `+234${phone.slice(1)}` : null) : null,
        privacyPolicyUrl: `${appUrl}/terms`,
      });

      log.info({ jobId: job.id, idType }, 'Smile ID session started');
      return NextResponse.json({
        success: true,
        data: {
          token,
          jobId: job.id,
          environment: cfg.environment,
          callbackUrl: cfg.callbackUrl,
          partnerId: cfg.partnerId,
          idType,
        },
      });
    } catch (error: any) {
      await prisma.smileIdJob.update({
        where: { id: job.id },
        data: { status: 'error', reason: 'token_request_failed', completedAt: new Date() },
      });
      log.error({ error: error.message }, 'Smile ID session failed');
      const status = error instanceof SmileIdError && error.status === 503 ? 503 : 502;
      return NextResponse.json({ error: 'We could not start face verification. Please try again, or upload your ID and selfie instead.' }, { status });
    }
  })
);
