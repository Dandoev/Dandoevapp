import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@supabase/supabase-js';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { getClientIp } from '@/lib/api-handler';
import { checkCode, normalizeNigerianPhone } from '@/lib/phone-verification';
import { recordSignIn } from '@/lib/sign-in-security';
import { supabaseAdmin } from '@/lib/supabase';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { resetCodeKey } from '@/lib/signup-verification';

const schema = z.object({
  phone: z.string().min(10).max(20),
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'),
  password: z.string().min(8, 'Use at least 8 characters').max(128),
});

const ADMIN_ROLES = ['super_admin', 'finance_admin', 'compliance_officer', 'operations_admin'];

/**
 * POST /api/auth/password-reset/verify   { phone, code, password }
 * Checks the SMS code, sets the new password and signs the customer in.
 */
export async function POST(req: NextRequest) {
  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }); }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check your details.' }, { status: 400 });
  const phone = normalizeNigerianPhone(parsed.data.phone);
  if (!phone) return NextResponse.json({ error: 'Enter your phone number, like 0803 123 4567.' }, { status: 400 });

  const rl = await checkRateLimit(`reset-verify:${getClientIp(req)}`, { maxRequests: 20, windowSeconds: 3600 });
  if (!rl.allowed) return rateLimitResponse(rl);

  const check = await checkCode(resetCodeKey(phone), parsed.data.code);
  if (!check.ok) {
    const message =
      check.reason === 'expired' ? 'That code has expired. Tap "Resend code".'
      : check.reason === 'locked' ? 'Too many wrong codes. Tap "Resend code" for a new one.'
      : `That code is not right. ${check.attemptsLeft} ${check.attemptsLeft === 1 ? 'try' : 'tries'} left.`;
    return NextResponse.json({ error: message, reason: check.reason }, { status: 400 });
  }

  const user = await prisma.user.findFirst({ where: { phone, isPhoneVerified: true }, select: { id: true, email: true, role: true } });
  if (!user || ADMIN_ROLES.includes(user.role)) return NextResponse.json({ error: 'That code has expired. Tap "Resend code".' }, { status: 400 });

  const log = logger.child({ route: 'auth/password-reset/verify', userId: user.id });
  const { error } = await supabaseAdmin.auth.admin.updateUserById(user.id, { password: parsed.data.password });
  if (error) {
    log.error({ error: error.message }, 'Could not set new password');
    return NextResponse.json({ error: 'We could not change your password. Please try again.' }, { status: 500 });
  }
  await prisma.auditLog.create({ data: { userId: user.id, action: 'password_reset_sms', resource: 'user', resourceId: user.id, details: 'Password reset with an SMS code.' } });

  const auth = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL || '', process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '', {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data } = await auth.auth.signInWithPassword({ email: user.email, password: parsed.data.password });
  if (data.session) await recordSignIn(req, user.id, 'mobile').catch(() => null);
  log.info('Password reset by SMS');
  return NextResponse.json({
    success: true,
    session: data.session ? { access_token: data.session.access_token, refresh_token: data.session.refresh_token } : null,
  });
}
