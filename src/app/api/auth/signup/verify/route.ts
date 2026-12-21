import { NextRequest, NextResponse } from 'next/server';
import { createFundingAccountInBackground } from '@/lib/funding-account';
import { createClient } from '@supabase/supabase-js';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { getClientIp } from '@/lib/api-handler';
import { checkCode } from '@/lib/phone-verification';
import { completeSignupSchema, placeholderEmail, signupCodeKey, signupTarget } from '@/lib/signup-verification';
import { recordSignIn } from '@/lib/sign-in-security';
import { welcomeNotice } from '@/lib/customer-notice';
import { supabaseAdmin } from '@/lib/supabase';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { setSessionCookies } from '@/lib/web-session';

/**
 * POST /api/auth/signup/verify
 *   { channel, phone | email, code, firstName, lastName, middleName?, password }
 *
 * Step 2 of creating an account: checks the code from /send-code, creates the
 * login (already confirmed) and the profile, and returns a session so the app
 * is signed in straight away.
 */
export async function POST(req: NextRequest) {
  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }); }
  const parsed = completeSignupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check your details.' }, { status: 400 });
  }
  const d = parsed.data;
  /** From the website: sign in with cookies instead of returning the session to the app. */
  const web = (body as { web?: unknown })?.web === true;
  const target = signupTarget(d.channel, d);
  if (!target) return NextResponse.json({ error: 'Check your phone number or email.' }, { status: 400 });

  const rl = await checkRateLimit(`signup-verify:${getClientIp(req)}`, { maxRequests: 20, windowSeconds: 3600 });
  if (!rl.allowed) return rateLimitResponse(rl);

  const check = await checkCode(signupCodeKey(d.channel, target), d.code);
  if (!check.ok) {
    const message =
      check.reason === 'expired' ? 'That code has expired. Tap "Resend code".'
      : check.reason === 'locked' ? 'Too many wrong codes. Tap "Resend code" for a new one.'
      : `That code is not right. ${check.attemptsLeft} ${check.attemptsLeft === 1 ? 'try' : 'tries'} left.`;
    return NextResponse.json({ error: message, reason: check.reason }, { status: 400 });
  }

  const log = logger.child({ route: 'auth/signup/verify', channel: d.channel });
  const email = d.channel === 'email' ? target : placeholderEmail(target);
  const phone = d.channel === 'phone' ? target : null;

  const taken = await prisma.user.findFirst({ where: phone ? { OR: [{ phone }, { email }] } : { email }, select: { id: true } });
  if (taken) {
    return NextResponse.json({ error: `This ${phone ? 'number' : 'email'} already has an account. Sign in instead.`, reason: 'exists' }, { status: 409 });
  }

  const { data: created, error: createError } = await supabaseAdmin.auth.admin.createUser({
    email,
    password: d.password,
    email_confirm: true, // the code proved it
    user_metadata: { firstName: d.firstName, lastName: d.lastName, role: 'customer', ...(phone ? { phone } : {}) },
  });
  if (createError || !created.user) {
    log.error({ error: createError?.message }, 'Creating login failed');
    const exists = /already/i.test(createError?.message ?? '');
    return NextResponse.json(
      { error: exists ? 'This account already exists. Sign in instead.' : 'We could not create your account. Please try again.', reason: exists ? 'exists' : undefined },
      { status: exists ? 409 : 500 }
    );
  }

  try {
    await prisma.$transaction([
      prisma.user.create({
        data: {
          id: created.user.id,
          email,
          firstName: d.firstName,
          lastName: d.lastName,
          middleName: d.middleName || null,
          phone,
          isPhoneVerified: !!phone,
          // They typed the code we emailed them.
          isEmailVerified: !phone,
          passwordHash: 'SUPABASE_AUTH',
          role: 'customer',
          customerStatus: 'registered',
        },
        select: { id: true },
      }),
      prisma.notification.create({ data: welcomeNotice(created.user.id, d.firstName) }),
      prisma.auditLog.create({
        data: {
          userId: created.user.id, action: 'signup_verified', resource: 'user', resourceId: created.user.id,
          details: phone ? `Signed up with phone ending ${phone.slice(-4)} (SMS code).` : 'Signed up with email (email code).',
        },
      }),
    ]);
  } catch (error: any) {
    // Don't leave a login without a profile behind.
    await supabaseAdmin.auth.admin.deleteUser(created.user.id).catch(() => null);
    log.error({ error: error.message }, 'Creating profile failed');
    return NextResponse.json(
      error.code === 'P2002'
        ? { error: 'This account already exists. Sign in instead.', reason: 'exists' }
        : { error: 'We could not create your account. Please try again.' },
      { status: error.code === 'P2002' ? 409 : 500 }
    );
  }

  // Their own transfer account (Wema) for topping up the wallet, once the phone is verified.
  if (phone) createFundingAccountInBackground(created.user.id);

  // Sign in for the app: a fresh client so no session is shared between requests.
  const auth = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL || '', process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '', {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: signedIn, error: signInError } = await auth.auth.signInWithPassword({ email, password: d.password });
  if (signInError || !signedIn.session) {
    log.error({ error: signInError?.message }, 'Sign-in after sign-up failed');
    return NextResponse.json({ success: true, session: null, message: 'Account created. Please sign in.' });
  }
  await recordSignIn(req, created.user.id, web ? 'web' : 'mobile').catch(() => null);

  log.info({ userId: created.user.id }, 'Account created after code check');
  if (web) {
    const response = NextResponse.json({ success: true, home: '/dashboard' });
    setSessionCookies(response.cookies, signedIn.session);
    return response;
  }
  return NextResponse.json({
    success: true,
    session: { access_token: signedIn.session.access_token, refresh_token: signedIn.session.refresh_token },
  });
}
