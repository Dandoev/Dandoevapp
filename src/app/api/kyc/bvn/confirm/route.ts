import { NextRequest, NextResponse } from 'next/server';
import { identityHash, ninHashField } from '@/lib/identity-uniqueness';
import { z } from 'zod';
import { withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { fetchBvnLookupDetails, MonoLookupError } from '@/lib/mono';
import { namesMatch, normalizeDob, isWatchListed } from '@/lib/bvn-matching';
import { encryptField, decryptField } from '@/lib/field-encryption';
import { loadOwnVerification, monoErrorResponse, publicStatus, MAX_OTP_ATTEMPTS } from '@/lib/bvn-verification';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const confirmSchema = z.object({
  verificationId: z.string().uuid(),
  otp: z.string().regex(/^\d{4,8}$/, 'Enter the code you received'),
  // Optional extra details to compare with the BVN record
  dateOfBirth: z.string().max(40).optional(),
  nin: z.string().regex(/^\d{11}$/, 'NIN must be 11 digits').optional(),
});

type Context = ApiContext & { validatedBody: z.infer<typeof confirmSchema> };

/** Plain words for why a BVN wasn't accepted. */
function mismatchMessage(reasons: string[], nameOnRecord: string | null): string {
  if (reasons.some((r) => r.startsWith('name'))) {
    return `The name on this BVN${nameOnRecord ? ` (${nameOnRecord})` : ''} is not the same as the name on your account. Check the BVN is yours.`;
  }
  if (reasons.some((r) => r.startsWith('date of birth'))) return 'The date of birth on this BVN is not the same as the one on your profile. Check your date of birth in Profile → Personal details.';
  if (reasons.some((r) => r.includes('watch-listed'))) return 'We cannot accept this BVN. Please contact us.';
  return 'We could not accept this BVN. Check the number and try again.';
}

/**
 * POST /api/kyc/bvn/confirm  { verificationId, otp, dateOfBirth?, nin? }
 * Exchanges the customer's code for the BVN record and compares it with their profile.
 *   verified → name (and date of birth / NIN, when given) match
 *   failed   → code was right but something doesn't match, or the BVN is watch-listed.
 *              No staff review: the rider is told what didn't match and can try again.
 */
export const POST = withAuth(
  withValidation(confirmSchema, async (req: NextRequest, ctx: Context) => {
    const userId = ctx.user.sub;
    const { verificationId, otp, dateOfBirth, nin } = ctx.validatedBody;
    const log = logger.child({ requestId: ctx.requestId, route: 'kyc/bvn/confirm', userId, verificationId });

    const v = await loadOwnVerification(verificationId, userId);
    if (!v) return NextResponse.json({ error: 'Verification not found' }, { status: 404 });
    if (v.status === 'expired') {
      return NextResponse.json({ error: 'This verification expired. Please enter your BVN again.', status: 'expired' }, { status: 410 });
    }
    if (v.status !== 'otp_sent' || !v.monoSessionId) {
      return NextResponse.json({ error: v.status === 'initiated' ? 'Request a code first.' : `This verification is already ${v.status}.` }, { status: 409 });
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { firstName: true, lastName: true, dateOfBirth: true },
    });
    if (!user) return NextResponse.json({ error: 'Account profile not found' }, { status: 404 });

    let identity;
    try {
      identity = await fetchBvnLookupDetails(v.monoSessionId, otp);
    } catch (error: any) {
      // Treat Mono's 4xx here as a wrong or expired code.
      if (error instanceof MonoLookupError && error.status >= 400 && error.status < 500) {
        const attempts = v.otpAttempts + 1;
        const exhausted = attempts >= MAX_OTP_ATTEMPTS;
        await prisma.bvnVerification.update({
          where: { id: v.id },
          data: {
            otpAttempts: attempts,
            ...(exhausted ? { status: 'failed', failureReason: 'Too many incorrect codes', monoSessionId: null, completedAt: new Date() } : {}),
          },
        });
        log.warn({ attempts }, 'Incorrect BVN code');
        return NextResponse.json(
          {
            error: exhausted
              ? 'Too many incorrect codes. Please enter your BVN again to start over.'
              : `That code didn't work. ${MAX_OTP_ATTEMPTS - attempts} attempt(s) left.`,
            status: exhausted ? 'failed' : 'otp_sent',
          },
          { status: 400 }
        );
      }
      log.error({ error: error.message }, 'Fetching BVN details failed');
      return monoErrorResponse(error, 'We could not complete BVN verification. Please try again.');
    }

    // ---- Compare the BVN record with the customer's details ----
    const bvnDob = normalizeDob(identity.dob);
    const givenDob = normalizeDob(dateOfBirth) ?? (user.dateOfBirth ? user.dateOfBirth.toISOString().slice(0, 10) : null);

    const nameMatched = namesMatch(user, identity);
    const dobMatched = givenDob && bvnDob ? givenDob === bvnDob : null; // null = nothing to compare
    const ninMatched = nin && identity.nin ? nin === identity.nin : null;
    const watchListed = isWatchListed(identity.watch_listed);
    // The BVN returned must be the one the customer entered.
    const bvnMatches = !identity.bvn || identity.bvn === decryptField(v.bvnEncrypted);

    const verified = nameMatched && dobMatched !== false && ninMatched !== false && !watchListed && bvnMatches;
    const reasons = [
      !nameMatched && 'name does not match',
      dobMatched === false && 'date of birth does not match',
      ninMatched === false && 'NIN does not match',
      watchListed && 'BVN is watch-listed',
      !bvnMatches && 'returned BVN differs from the one entered',
    ].filter(Boolean) as string[];

    const bvnFullName = [identity.first_name, identity.middle_name, identity.last_name].filter(Boolean).join(' ') || null;

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.bvnVerification.update({
        where: { id: v.id },
        data: {
          status: verified ? 'verified' : 'failed',
          monoSessionId: null,
          bvnFullName,
          bvnDob,
          nameMatched,
          dobMatched,
          ninMatched,
          watchListed,
          failureReason: reasons.length ? reasons.join('; ') : null,
          completedAt: new Date(),
        },
      });

      await tx.user.update({
        where: { id: userId },
        data: {
          ...(verified ? { bvn: v.bvnEncrypted, bvnHash: identityHash('bvn', decryptField(v.bvnEncrypted)), bvnVerified: true, bvnVerifiedAt: new Date() } : {}), // already encrypted
          ...(nin && ninMatched ? { ninNumber: encryptField(nin), ...ninHashField(nin) } : {}),
          // The date of birth on the BVN record fills an empty profile date.
          ...(verified && bvnDob && !user.dateOfBirth ? { dateOfBirth: new Date(`${bvnDob}T00:00:00Z`) } : {}),
        },
      });

      await tx.auditLog.create({
        data: {
          userId,
          action: verified ? 'bvn_verified' : 'bvn_mismatch',
          resource: 'bvn_verification',
          resourceId: v.id,
          details: verified
            ? `BVN ending ${v.bvnLast4} verified via Mono.`
            : `BVN ending ${v.bvnLast4} not accepted: ${reasons.join('; ')}.`,
        },
      });

      return result;
    });

    log.info({ verified, reasons }, 'BVN lookup completed');

    return NextResponse.json({
      success: true,
      message: verified
        ? 'Your BVN has been verified.'
        : mismatchMessage(reasons, bvnFullName),
      data: publicStatus(updated),
    });
  })
);
