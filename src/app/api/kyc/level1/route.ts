import { NextRequest, NextResponse } from 'next/server';
import { identityTakenByOther, IdentityInUseError, ninHashField } from '@/lib/identity-uniqueness';
import { z } from 'zod';
import { withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { namesMatch } from '@/lib/bvn-matching';
import { encryptField } from '@/lib/field-encryption';
import { lookupNin, monoEnabled, MonoLookupError, ninFullName, parseMonoRecordDate } from '@/lib/mono';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const schema = z.object({
  kind: z.enum(['bvn', 'nin']),
  number: z.string().trim().regex(/^\d{11}$/, 'It must be 11 numbers.'),
});
type Context = ApiContext & { validatedBody: z.infer<typeof schema> };

/**
 * POST /api/kyc/level1   { kind: 'nin' | 'bvn', number }
 * NIN verification runs directly through Mono Lookup v3 (/v3/lookup/nin).
 * BVN verification runs through Mono BVN iGree OTP (/api/kyc/bvn/start).
 */
export const POST = withAuth(
  withValidation(schema, async (_req: NextRequest, ctx: Context) => {
    const userId = ctx.user.sub;
    const { kind, number } = ctx.validatedBody;
    const log = logger.child({ requestId: ctx.requestId, route: 'kyc/level1', userId, kind });

    if (kind === 'bvn') {
      return NextResponse.json(
        { error: 'BVN verification uses Mono bank OTP. Please verify on the BVN screen.' },
        { status: 400 }
      );
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { firstName: true, lastName: true, ninVerified: true, dateOfBirth: true },
    });
    if (!user) return NextResponse.json({ error: 'Account not found.' }, { status: 404 });
    if (user.ninVerified) {
      return NextResponse.json({ success: true, data: { verified: true, already: true } });
    }

    if (!(await monoEnabled())) {
      return NextResponse.json({ error: 'Mono NIN verification is not configured right now.' }, { status: 503 });
    }

    const rl = await checkRateLimit(`kyc-level1:${userId}:nin`, { maxRequests: 5, windowSeconds: 86_400 });
    if (!rl.allowed) return rateLimitResponse(rl);

    // One person, one account: refuse before a (billed) lookup.
    if (await identityTakenByOther(userId, 'nin', number)) {
      return NextResponse.json({ error: new IdentityInUseError('nin').message, code: 'NIN_IN_USE' }, { status: 409 });
    }

    let result;
    try {
      const knownDob = user.dateOfBirth ? user.dateOfBirth.toISOString().slice(0, 10) : undefined;
      result = await lookupNin(number, knownDob);
    } catch (error: any) {
      log.error({ error: error.message, status: error instanceof MonoLookupError ? error.status : undefined }, 'Mono NIN lookup failed');
      const status = error instanceof MonoLookupError && error.status >= 400 && error.status < 500 ? 400 : 502;
      return NextResponse.json({ error: error.message || 'We could not check your NIN right now. Please try again.' }, { status });
    }

    if (!result) {
      return NextResponse.json({ error: "We couldn't find this NIN. Check the 11 numbers and try again.", reason: 'not_found' }, { status: 400 });
    }

    const firstName = result.first_name ?? result.firstname;
    const middleName = result.middle_name ?? result.middlename;
    const lastName = result.last_name ?? result.surname;
    const recordName = ninFullName(result);
    const fallbackParts = recordName ? recordName.split(/\s+/) : [];
    const matched = namesMatch(
      { firstName: user.firstName, lastName: user.lastName },
      {
        first_name: firstName ?? fallbackParts[0],
        middle_name: middleName ?? (fallbackParts.length > 2 ? fallbackParts.slice(1, -1).join(' ') : undefined),
        last_name: lastName ?? (fallbackParts.length > 1 ? fallbackParts[fallbackParts.length - 1] : undefined),
      }
    );

    if (!matched) {
      log.warn('Mono NIN name mismatch');
      await prisma.auditLog.create({
        data: { userId, action: 'nin_name_mismatch', resource: 'user', resourceId: userId, details: `NIN ending ${number.slice(-4)}: name on record does not match the account.` },
      });
      return NextResponse.json({
        error: `The name on this NIN is not the same as your account name (${user.firstName} ${user.lastName}). Use your own NIN. If your name is spelt differently, correct it in Profile → Personal details and try again, or contact us.`,
        reason: 'name_mismatch',
      }, { status: 400 });
    }

    const now = new Date();
    const dob = parseMonoRecordDate(result.date_of_birth ?? result.dob ?? result.birthdate);
    await prisma.$transaction([
      prisma.user.update({
        where: { id: userId },
        data: {
          ninNumber: encryptField(number),
          ...ninHashField(number),
          ninVerified: true,
          ninVerifiedAt: now,
          ...(dob && !user.dateOfBirth ? { dateOfBirth: dob } : {}),
        },
      }),
      prisma.auditLog.create({
        data: { userId, action: 'nin_verified', resource: 'user', resourceId: userId, details: `NIN ending ${number.slice(-4)} verified with Mono.` },
      }),
    ]);

    log.info('Mono NIN verified');
    return NextResponse.json({ success: true, data: { verified: true, nameOnRecord: recordName } });
  })
);
