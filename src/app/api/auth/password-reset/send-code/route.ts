import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { getClientIp } from '@/lib/api-handler';
import { createCode, clearCode, maskPhone, normalizeNigerianPhone, CODE_TTL_SECONDS, RESEND_AFTER_SECONDS } from '@/lib/phone-verification';
import { sendSms } from '@/lib/termii';
import { resetCodeKey } from '@/lib/signup-verification';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const schema = z.object({ phone: z.string().min(10).max(20) });

/**
 * POST /api/auth/password-reset/send-code   { phone }
 * Forgot password for accounts that sign in with a phone number: texts a 6-digit code.
 * The answer is the same whether or not the number has an account.
 */
export async function POST(req: NextRequest) {
  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }); }
  const parsed = schema.safeParse(body);
  const phone = parsed.success ? normalizeNigerianPhone(parsed.data.phone) : null;
  if (!phone) return NextResponse.json({ error: 'Enter your phone number, like 0803 123 4567.' }, { status: 400 });

  const [byIp, byPhone] = await Promise.all([
    checkRateLimit(`reset-code-ip:${getClientIp(req)}`, { maxRequests: 10, windowSeconds: 3600 }),
    checkRateLimit(`reset-code:${phone}`, { maxRequests: 5, windowSeconds: 86_400 }),
  ]);
  if (!byIp.allowed) return rateLimitResponse(byIp);
  if (!byPhone.allowed) return rateLimitResponse(byPhone);

  const ok = NextResponse.json({ success: true, data: { sentTo: maskPhone(phone), expiresIn: CODE_TTL_SECONDS, resendAfter: RESEND_AFTER_SECONDS } });

  const user = await prisma.user.findFirst({ where: { phone, isPhoneVerified: true }, select: { id: true } });
  if (!user) return ok; // don't reveal which numbers have accounts

  const result = await createCode(resetCodeKey(phone), phone);
  if ('retryAfter' in result) {
    return NextResponse.json({ error: `Please wait ${result.retryAfter}s before asking for another code.`, retryAfter: result.retryAfter }, { status: 429 });
  }
  try {
    logger.info({ phone: maskPhone(phone), route: 'auth/password-reset/send-code' }, 'Dispatching password reset OTP');
    const smsRes = await sendSms(phone, `Your DandoEV password reset code is ${result.code}. It expires in ${CODE_TTL_SECONDS / 60} minutes. Never share it with anyone.`, 'otp');
    logger.info({ phone: maskPhone(phone), messageId: smsRes?.message_id, route: 'auth/password-reset/send-code' }, 'Password reset OTP sent');
  } catch (error: any) {
    await clearCode(resetCodeKey(phone)).catch(() => {});
    logger.error({ error: error.message, route: 'auth/password-reset/send-code' }, 'Could not send reset code');
    return NextResponse.json({ error: 'We could not send the text. Please try again.' }, { status: 502 });
  }
  if (process.env.NODE_ENV !== 'production') logger.warn({ code: result.code }, 'Development reset code');
  return ok;
}
