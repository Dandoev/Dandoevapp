import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { getKycProgress, stageBlockedReason } from '@/lib/kyc-levels';
import { encryptField } from '@/lib/field-encryption';
import { BytidError, bytidConfig, bytidReference, lookupFullName, lookupIdNumber, lookupNameMatches, parseRecordDate } from '@/lib/bytid';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const schema = z.object({
  kind: z.enum(['bvn', 'nin']),
  number: z.string().trim().regex(/^\d{11}$/, 'It must be 11 numbers.'),
});
type Context = ApiContext & { validatedBody: z.infer<typeof schema> };

const LABEL = { bvn: 'BVN', nin: 'NIN' } as const;

/**
 * POST /api/kyc/level1   { kind: 'bvn' | 'nin', number }
 * BVN is Level 1; NIN is the first part of Level 2 (before the live selfie).
 *
 * Level 1: the customer types their BVN, then their NIN. Each is looked up with Bytid
 * and the name on the record must match the name on the account. No staff review:
 * the answer is immediate. Both verified = Level 1 done.
 */
export const POST = withAuth(
  withValidation(schema, async (_req: NextRequest, ctx: Context) => {
    const userId = ctx.user.sub;
    const { kind, number } = ctx.validatedBody;
    const log = logger.child({ requestId: ctx.requestId, route: 'kyc/level1', userId, kind });

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { firstName: true, lastName: true, bvnVerified: true, ninVerified: true, dateOfBirth: true },
    });
    if (!user) return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
    if ((kind === 'bvn' && user.bvnVerified) || (kind === 'nin' && user.ninVerified)) {
      return NextResponse.json({ success: true, data: { verified: true, already: true } });
    }

    const blocked = stageBlockedReason(await getKycProgress(userId), kind === 'bvn' ? 'level1' : 'level2');
    if (blocked) return NextResponse.json({ error: blocked, code: 'STAGE_LOCKED' }, { status: 412 });

    if (!(await bytidConfig()).enabled) {
      return NextResponse.json({ error: 'This check is not available right now. Please try again later.' }, { status: 503 });
    }

    // Each lookup is billed: a few tries a day is plenty for typos.
    const rl = await checkRateLimit(`kyc-level1:${userId}:${kind}`, { maxRequests: 5, windowSeconds: 86_400 });
    if (!rl.allowed) return rateLimitResponse(rl);

    let result;
    try {
      result = await lookupIdNumber(kind, {
        idNumber: number,
        reference: bytidReference(`l1${kind}`, `${userId.slice(0, 8)}${Date.now()}`),
        firstName: user.firstName,
        lastName: user.lastName,
      });
    } catch (error: any) {
      log.error({ error: error.message, code: error instanceof BytidError ? error.code : undefined }, 'Bytid lookup failed');
      return NextResponse.json({ error: 'We could not check it just now. Please try again in a few minutes.' }, { status: 502 });
    }

    if (result.status === 'failed') {
      return NextResponse.json({ error: `The ${LABEL[kind]} office is not answering right now. Please try again in a few minutes.`, reason: 'unavailable' }, { status: 502 });
    }
    if (result.status === 'not_found') {
      return NextResponse.json({ error: `We couldn't find this ${LABEL[kind]}. Check the 11 numbers and try again.`, reason: 'not_found' }, { status: 400 });
    }

    const recordName = lookupFullName(result);
    if (!lookupNameMatches(result, user.firstName, user.lastName)) {
      log.warn('Level 1 name mismatch');
      await prisma.auditLog.create({
        data: { userId, action: `${kind}_name_mismatch`, resource: 'user', resourceId: userId, details: `${LABEL[kind]} ending ${number.slice(-4)}: name on record does not match the account.` },
      });
      return NextResponse.json({
        error: `The name on this ${LABEL[kind]} is not the same as your account name (${user.firstName} ${user.lastName}). Use your own ${LABEL[kind]}, or contact us if your name is spelt differently.`,
        reason: 'name_mismatch',
      }, { status: 400 });
    }

    const now = new Date();
    const dob = parseRecordDate(result.data?.date_of_birth);
    await prisma.$transaction([
      prisma.user.update({
        where: { id: userId },
        data: kind === 'bvn'
          ? { bvn: encryptField(number), bvnVerified: true, bvnVerifiedAt: now, ...(dob && !user.dateOfBirth ? { dateOfBirth: dob } : {}) }
          : { ninNumber: encryptField(number), ninVerified: true, ninVerifiedAt: now, ...(dob && !user.dateOfBirth ? { dateOfBirth: dob } : {}) },
      }),
      ...(kind === 'bvn'
        ? [prisma.bvnVerification.create({
            data: {
              userId, status: 'verified', bvnEncrypted: encryptField(number), bvnLast4: number.slice(-4),
              sessionExpiresAt: now, bvnFullName: recordName, bvnDob: dob?.toISOString().slice(0, 10) ?? null,
              nameMatched: true, completedAt: now,
            },
          })]
        : []),
      prisma.auditLog.create({
        data: { userId, action: `${kind}_verified`, resource: 'user', resourceId: userId, details: `${LABEL[kind]} ending ${number.slice(-4)} verified with Bytid.` },
      }),
    ]);

    log.info('Level 1 number verified');
    return NextResponse.json({ success: true, data: { verified: true, nameOnRecord: recordName } });
  })
);
