import { NextRequest, NextResponse } from 'next/server';
import { getSetting } from '@/lib/integration-settings';
import { z } from 'zod';
import { withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { createCode, clearCode, maskPhone, normalizeNigerianPhone, CODE_TTL_SECONDS, RESEND_AFTER_SECONDS } from '@/lib/phone-verification';
import { sendSms } from '@/lib/termii';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const schema = z.object({ phone: z.string().min(10).max(20).optional() });
type Context = ApiContext & { validatedBody: z.infer<typeof schema> };

/**
 * POST /api/user/phone/send-code   { phone? }
 * Texts a 6-digit code to the given number (or the one on the account).
 */
export const POST = withAuth(
  withValidation(schema, async (req: NextRequest, ctx: Context) => {
    const userId = ctx.user.sub;
    const log = logger.child({ requestId: ctx.requestId, route: 'user/phone/send-code', userId });

    const user = await prisma.user.findUnique({ where: { id: userId }, select: { phone: true, isPhoneVerified: true } });
    const phone = normalizeNigerianPhone(ctx.validatedBody.phone ?? user?.phone ?? '');
    if (!phone) {
      return NextResponse.json({ error: 'Enter a Nigerian mobile number, like 0803 123 4567.' }, { status: 400 });
    }
    if (user?.isPhoneVerified && user.phone === phone) {
      return NextResponse.json({ error: 'This number is already verified.' }, { status: 409 });
    }
    const taken = await prisma.user.findFirst({ where: { phone, id: { not: userId } }, select: { id: true } });
    if (taken) {
      return NextResponse.json({ error: 'This number is already linked to another account.' }, { status: 409 });
    }

    const rl = await checkRateLimit(`phone-otp-send:${userId}`, { maxRequests: 5, windowSeconds: 3600 });
    if (!rl.allowed) return rateLimitResponse(rl);

    const result = await createCode(userId, phone);
    if ('retryAfter' in result) {
      return NextResponse.json(
        { error: `Please wait ${result.retryAfter}s before asking for another code.`, retryAfter: result.retryAfter },
        { status: 429 }
      );
    }

    try {
      if (!(await getSetting('TERMII_API_KEY')) && process.env.NODE_ENV === 'production') {
        throw new Error('TERMII_API_KEY is not set');
      }
      log.info({ phone: maskPhone(phone) }, 'Dispatching phone verification OTP');
      const smsRes = await sendSms(
        phone,
        `Your DandoEV code is ${result.code}. It expires in ${CODE_TTL_SECONDS / 60} minutes. Never share it with anyone.`,
        'otp'
      );
      log.info({ phone: maskPhone(phone), messageId: smsRes?.message_id }, 'Phone verification OTP sent');
    } catch (error: any) {
      await clearCode(userId).catch(() => {});
      log.error({ error: error.message }, 'Could not send phone code');
      return NextResponse.json({ error: 'We could not send the text. Please try again.' }, { status: 502 });
    }
    if (!(await getSetting('TERMII_API_KEY')) && process.env.NODE_ENV !== 'production') {
      log.warn({ code: result.code }, 'TERMII_API_KEY not set: development phone code');
    }

    return NextResponse.json({
      success: true,
      data: { phone: maskPhone(phone), expiresIn: CODE_TTL_SECONDS, resendAfter: RESEND_AFTER_SECONDS },
    });
  })
);
