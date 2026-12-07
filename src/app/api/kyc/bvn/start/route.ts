import { NextRequest, NextResponse } from 'next/server';
import { identityTakenByOther, IdentityInUseError } from '@/lib/identity-uniqueness';
import { z } from 'zod';
import { withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { initiateBvnLookup } from '@/lib/mono';
import { encryptField } from '@/lib/field-encryption';
import { BVN_SESSION_MINUTES, BVN_STARTS_PER_HOUR, monoErrorResponse, publicStatus } from '@/lib/bvn-verification';
import { getKycProgress, stageBlockedReason } from '@/lib/kyc-levels';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const startSchema = z.object({
  bvn: z.string().regex(/^\d{11}$/, 'BVN must be 11 digits'),
});

type Context = ApiContext & { validatedBody: z.infer<typeof startSchema> };

/**
 * POST /api/kyc/bvn/start  { bvn }
 * Starts a Mono BVN lookup. Returns where the one-time code can be sent
 * (masked phone numbers / email registered on the BVN).
 */
export const POST = withAuth(
  withValidation(startSchema, async (req: NextRequest, ctx: Context) => {
    const userId = ctx.user.sub;
    const { bvn } = ctx.validatedBody;
    const log = logger.child({ requestId: ctx.requestId, route: 'kyc/bvn/start', userId });

    const user = await prisma.user.findUnique({ where: { id: userId }, select: { bvnVerified: true } });
    if (user?.bvnVerified) {
      return NextResponse.json({ error: 'Your BVN is already verified.' }, { status: 409 });
    }

    // Rider verification comes before KYC.
    const blocked = stageBlockedReason(await getKycProgress(userId), 'level1');
    if (blocked) return NextResponse.json({ error: blocked, code: 'STAGE_LOCKED' }, { status: 412 });

    // Each lookup is billed by Mono — limit how often a customer can start one.
    const rl = await checkRateLimit(`bvn-start:${userId}`, { maxRequests: BVN_STARTS_PER_HOUR, windowSeconds: 3600 });
    if (!rl.allowed) return rateLimitResponse(rl);

    // One person, one account: refuse before a (billed) lookup.
    if (await identityTakenByOther(userId, 'bvn', bvn)) {
      return NextResponse.json({ error: new IdentityInUseError('bvn').message, code: 'BVN_IN_USE' }, { status: 409 });
    }

    try {
      const { session_id, methods } = await initiateBvnLookup(bvn);

      // Close any earlier open attempt so only one is active.
      await prisma.bvnVerification.updateMany({
        where: { userId, status: { in: ['initiated', 'otp_sent'] } },
        data: { status: 'expired', monoSessionId: null, completedAt: new Date() },
      });

      const verification = await prisma.bvnVerification.create({
        data: {
          userId,
          bvnEncrypted: encryptField(bvn),
          bvnLast4: bvn.slice(-4),
          monoSessionId: session_id,
          sessionExpiresAt: new Date(Date.now() + BVN_SESSION_MINUTES * 60_000),
        },
      });

      log.info({ verificationId: verification.id }, 'BVN lookup started');
      return NextResponse.json({
        success: true,
        data: { ...publicStatus(verification), methods: methods ?? [] },
      });
    } catch (error: any) {
      log.warn({ error: error.message }, 'BVN lookup start failed');
      return monoErrorResponse(error, 'We could not start BVN verification. Check the number and try again.');
    }
  })
);
