import { NextRequest, NextResponse } from 'next/server';
import { validateRequest } from '@/lib/validate';
import { signinSchema } from '@/lib/schemas';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limiter';
import { getClientIp } from '@/lib/api-handler';
import { freshAuthClient } from '@/lib/supabase';
import prisma from '@/lib/prisma';
import { ensureUserProfile } from '@/lib/user-profile';
import { recordSignIn } from '@/lib/sign-in-security';
import logger from '@/lib/logger';
import crypto from 'crypto';
import { homeFor, setSessionCookies } from '@/lib/web-session';

export async function POST(req: NextRequest) {
  const requestId = req.headers.get('x-request-id') || crypto.randomUUID();
  const log = logger.child({ requestId, route: 'auth/signin' });

  try {
    // ---- Input Validation ----
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
    }

    const validation = validateRequest(signinSchema, body);
    if (!validation.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validation.errors },
        { status: 400 }
      );
    }

    const { email, password } = validation.data!;

    // ---- Rate Limiting ----
    const ip = getClientIp(req);
    const rlResult = await checkRateLimit(`signin:${ip}:${email}`, RATE_LIMITS.AUTH_SIGNIN);
    if (!rlResult.allowed) {
      return rateLimitResponse(rlResult);
    }

    // ---- Authenticate via Supabase ----
    const { data: authData, error: authError } = await freshAuthClient().auth.signInWithPassword({
      email,
      password,
    });

    if (authError || !authData.user || !authData.session) {
      log.warn({ email, error: authError?.message }, 'Invalid credentials attempt');
      return NextResponse.json({ error: 'Invalid credentials' }, { status: 401 });
    }

    // Accounts created in the mobile app may not have a profile row yet.
    await ensureUserProfile({
      sub: authData.user.id,
      email: authData.user.email || '',
      role: (authData.user.app_metadata?.role as string) || 'customer',
      firstName: authData.user.user_metadata?.firstName,
      lastName: authData.user.user_metadata?.lastName,
    });

    // Update last login in local DB
    await prisma.user.updateMany({
      where: { id: authData.user.id },
      data: { lastLoginAt: new Date() },
    });

    await recordSignIn(req, authData.user.id, 'web');

    log.info({ userId: authData.user.id }, 'User signed in via Supabase');
    // The role in our database decides where the website takes them (staff → admin).
    const role = (await prisma.user.findUnique({ where: { id: authData.user.id }, select: { role: true } }))?.role
      ?? ((authData.user.app_metadata?.role as string) || 'customer');

    const response = NextResponse.json({
      success: true,
      message: 'Signed in successfully',
      user: {
        id: authData.user.id,
        email: authData.user.email,
        firstName: authData.user.user_metadata?.firstName,
        lastName: authData.user.user_metadata?.lastName,
        role,
      },
      home: homeFor(role),
      accessToken: authData.session.access_token,
    });

    // Sign-in cookies (the proxy renews the token when it runs out).
    setSessionCookies(response.cookies, authData.session);

    return response;
  } catch (error: any) {
    log.error({ error: error.message }, 'Signin error');
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
