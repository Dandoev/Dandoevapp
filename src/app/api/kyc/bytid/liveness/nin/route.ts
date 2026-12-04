import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { encryptField } from '@/lib/field-encryption';
import { BytidError } from '@/lib/bytid';
import { finishBytidLevel2 } from '@/lib/bytid-level2';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const schema = z.object({
  nin: z.string().trim().regex(/^\d{11}$/, 'Your NIN is 11 numbers. Count them again.'),
});
type Context = ApiContext & { validatedBody: z.infer<typeof schema> };

/** Bytid keeps a live selfie for 30 minutes; a little less to be safe. */
const SELFIE_VALID_MS = 28 * 60_000;

/**
 * POST /api/kyc/bytid/liveness/nin   { nin }
 * Level 2, step 2: after the live selfie, the rider types their NIN. We look it up with NIMC
 * (through Bytid) and match the NIN photo to the selfie they just took.
 * Answers: { state: 'done', status: 'clear' | 'block' | …, message } or an error asking to retake the selfie.
 */
export const POST = withAuth(
  withValidation(schema, async (_req: NextRequest, ctx: Context) => {
    const userId = ctx.user.sub;
    const log = logger.child({ requestId: ctx.requestId, route: 'kyc/bytid/liveness/nin', userId });

    const job = await prisma.smileIdJob.findFirst({
      where: { userId, provider: 'bytid', status: 'initiated', livenessSessionId: { not: null }, livenessPassed: true, submittedAt: null },
      orderBy: { createdAt: 'desc' },
      select: { id: true, createdAt: true },
    });
    if (!job || Date.now() - job.createdAt.getTime() > SELFIE_VALID_MS) {
      return NextResponse.json({ error: 'Your selfie has expired. Please take it again, then type your NIN straight after.', code: 'SELFIE_EXPIRED' }, { status: 410 });
    }

    const rl = await checkRateLimit(`bytid-nin:${userId}`, { maxRequests: 5, windowSeconds: 86_400 });
    if (!rl.allowed) return rateLimitResponse(rl);

    const { nin } = ctx.validatedBody;
    await prisma.smileIdJob.update({ where: { id: job.id }, data: { idNumberEncrypted: encryptField(nin), idNumberLast4: nin.slice(-4) } });

    try {
      const outcome = await finishBytidLevel2(job.id, log);
      return NextResponse.json({ success: true, data: outcome });
    } catch (error: any) {
      log.error({ error: error.message, code: error instanceof BytidError ? error.code : undefined }, 'NIN face match failed');
      return NextResponse.json({ error: 'We could not check your NIN just now. Please try again in a minute.' }, { status: 502 });
    }
  })
);
