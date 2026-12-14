import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@supabase/supabase-js';
import { validateRequest } from '@/lib/validate';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limiter';
import { getClientIp } from '@/lib/api-handler';
import { normalizeNigerianPhone } from '@/lib/phone-verification';
import { recordSignIn } from '@/lib/sign-in-security';
import { supabaseAdmin } from '@/lib/supabase';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { homeFor, setSessionCookies } from '@/lib/web-session';
import crypto from 'crypto';

const schema = z.object({
  phone: z.string().min(10).max(20),
  password: z.string().min(1).max(200),
  /** From the website: sign in with cookies instead of returning the session to the app. */
  web: z.boolean().optional(),
});

const ADMIN_ROLES = ['super_admin', 'finance_admin', 'compliance_officer', 'operations_admin'];
const WRONG = 'That phone number and password don’t match.';

/**
 * POST /api/auth/phone-signin   { phone, password }
 *
 * Sign in with a verified phone number instead of email. The number is
 * matched to the account, then Supabase checks the password as usual and the
 * session is returned for the app to store. Only numbers verified by SMS can
 * be used, and unknown numbers get the same answer as a wrong password.
 */
export async function POST(req: NextRequest) {
  const requestId = req.headers.get('x-request-id') || crypto.randomUUID();
  const log = logger.child({ requestId, route: 'auth/phone-signin' });

  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }); }
  const validation = validateRequest(schema, body);
  if (!validation.success) return NextResponse.json({ error: 'Enter your phone number and password.' }, { status: 400 });

  const phone = normalizeNigerianPhone(validation.data!.phone);
  if (!phone) return NextResponse.json({ error: 'Enter a Nigerian mobile number, like 0803 123 4567.' }, { status: 400 });

  const ip = getClientIp(req);
  const [byPair, byPhone] = await Promise.all([
    checkRateLimit(`signin:${ip}:${phone}`, RATE_LIMITS.AUTH_SIGNIN),
    checkRateLimit(`signin-phone:${phone}`, { maxRequests: 10, windowSeconds: 3600 }),
  ]);
  if (!byPair.allowed) return rateLimitResponse(byPair);
  if (!byPhone.allowed) return rateLimitResponse(byPhone);

  try {
    const user = await prisma.user.findFirst({
      where: { phone, isPhoneVerified: true },
      select: { id: true, email: true, role: true },
    });
    if (!user) {
      log.warn('Phone sign-in for unknown or unverified number');
      return NextResponse.json({ error: WRONG }, { status: 401 });
    }

    // A fresh client per request, so no session is ever shared between requests.
    const auth = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL || '', process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '', {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await auth.auth.signInWithPassword({ email: user.email, password: validation.data!.password });
    if (error || !data.session) {
      log.warn({ userId: user.id }, 'Phone sign-in with wrong password');
      return NextResponse.json({ error: WRONG }, { status: 401 });
    }

    if (ADMIN_ROLES.includes(user.role)) {
      await supabaseAdmin.auth.admin.signOut(data.session.access_token).catch(() => null);
      return NextResponse.json({ error: 'Admin accounts can only sign in on the DandoEV web app.' }, { status: 403 });
    }

    await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
    const web = validation.data!.web === true;
    await recordSignIn(req, user.id, web ? 'web' : 'mobile');

    log.info({ userId: user.id }, 'Signed in with phone');
    if (web) {
      const response = NextResponse.json({ success: true, home: homeFor(user.role) });
      setSessionCookies(response.cookies, data.session);
      return response;
    }
    return NextResponse.json({
      success: true,
      session: { access_token: data.session.access_token, refresh_token: data.session.refresh_token },
      email: user.email,
    });
  } catch (error: any) {
    log.error({ error: error.message }, 'Phone sign-in error');
    return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
  }
}
