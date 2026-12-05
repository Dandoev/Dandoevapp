import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { getClientIp } from '@/lib/api-handler';
import { createCode, clearCode, maskPhone, CODE_TTL_SECONDS, RESEND_AFTER_SECONDS } from '@/lib/phone-verification';
import { codeEmailHtml, maskEmail, sendCodeSchema, signupCodeKey, signupTarget } from '@/lib/signup-verification';
import { getSetting } from '@/lib/integration-settings';
import { sendSms } from '@/lib/termii';
import { sendEmail } from '@/lib/resend';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/**
 * POST /api/auth/signup/send-code   { channel: 'phone', phone } | { channel: 'email', email }
 *
 * Step 1 of creating an account: texts (or emails) a 6-digit code. The account
 * is made by /api/auth/signup/verify once the code is right. Also used for "Resend code".
 */
export async function POST(req: NextRequest) {
  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }); }
  const parsed = sendCodeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check your details.' }, { status: 400 });
  }
  const { channel } = parsed.data;
  const target = signupTarget(channel, parsed.data as { phone?: string; email?: string });
  if (!target) {
    return NextResponse.json(
      { error: channel === 'phone' ? 'Enter a Nigerian mobile number, like 0803 123 4567.' : 'Enter a valid email address.' },
      { status: 400 }
    );
  }

  const ip = getClientIp(req);
  const [byIp, byTarget] = await Promise.all([
    checkRateLimit(`signup-code-ip:${ip}`, { maxRequests: 15, windowSeconds: 3600 }),
    checkRateLimit(`signup-code:${target}`, { maxRequests: 5, windowSeconds: 86400 }),
  ]);
  if (!byIp.allowed) return rateLimitResponse(byIp);
  if (!byTarget.allowed) return rateLimitResponse(byTarget);

  const existing = await prisma.user.findFirst({
    where: channel === 'phone' ? { phone: target } : { email: target },
    select: { id: true },
  });
  if (existing) {
    return NextResponse.json(
      { error: `This ${channel === 'phone' ? 'number' : 'email'} already has an account. Sign in instead.`, reason: 'exists' },
      { status: 409 }
    );
  }

  const result = await createCode(signupCodeKey(channel, target), target);
  if ('retryAfter' in result) {
    return NextResponse.json(
      { error: `Please wait ${result.retryAfter}s before asking for another code.`, retryAfter: result.retryAfter },
      { status: 429 }
    );
  }

  const log = logger.child({ route: 'auth/signup/send-code', channel });
  const minutes = CODE_TTL_SECONDS / 60;
  try {
    if (channel === 'phone') {
      if (!(await getSetting('TERMII_API_KEY')) && process.env.NODE_ENV === 'production') throw new Error('TERMII_API_KEY is not set');
      log.info({ target: maskPhone(target) }, 'Dispatching signup OTP via SMS');
      const smsRes = await sendSms(target, `Your DandoEV code is ${result.code}. It expires in ${minutes} minutes. Never share it with anyone.`, 'otp');
      log.info({ target: maskPhone(target), messageId: smsRes?.message_id }, 'Signup SMS OTP sent');
    } else {
      if (!(await getSetting('RESEND_API_KEY')) && process.env.NODE_ENV === 'production') throw new Error('RESEND_API_KEY is not set');
      log.info({ target: maskEmail(target) }, 'Dispatching signup OTP via email');
      await sendEmail(target, `${result.code} is your DandoEV code`, codeEmailHtml(result.code, minutes));
      log.info({ target: maskEmail(target) }, 'Signup email OTP sent');
    }
  } catch (error: any) {
    await clearCode(signupCodeKey(channel, target)).catch(() => {});
    log.error({ error: error.message }, 'Could not send sign-up code');
    return NextResponse.json(
      { error: channel === 'phone' ? 'We could not send the text. Please try again.' : 'We could not send the email. Please try again.' },
      { status: 502 }
    );
  }
  if (process.env.NODE_ENV !== 'production') log.warn({ code: result.code }, 'Development sign-up code');

  return NextResponse.json({
    success: true,
    data: {
      sentTo: channel === 'phone' ? maskPhone(target) : maskEmail(target),
      expiresIn: CODE_TTL_SECONDS,
      resendAfter: RESEND_AFTER_SECONDS,
    },
  });
}
