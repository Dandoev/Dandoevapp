import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limiter';
import { freshAuthClient } from '@/lib/supabase';
import logger from '@/lib/logger';
import { clearSessionCookies, setSessionCookies } from '@/lib/web-session';

export async function POST(req: NextRequest) {
  const log = logger.child({ route: 'auth/refresh' });

  try {
    const refreshToken = req.cookies.get('refreshToken')?.value;
    if (!refreshToken) {
      return NextResponse.json({ error: 'No refresh token provided' }, { status: 401 });
    }

    // Rate limiting (simplified for now as we don't have decoded sub readily available)
    const rlResult = await checkRateLimit(`refresh:${refreshToken.slice(-10)}`, RATE_LIMITS.AUTH_REFRESH);
    if (!rlResult.allowed) return rateLimitResponse(rlResult);

    // ---- Refresh via Supabase ----
    const { data: authData, error: authError } = await freshAuthClient().auth.refreshSession({
      refresh_token: refreshToken
    });

    if (authError || !authData.session) {
      log.warn({ error: authError?.message }, 'Token refresh failed');
      const response = NextResponse.json({ error: 'Session expired' }, { status: 401 });
      clearSessionCookies(response.cookies);
      return response;
    }

    const response = NextResponse.json({
      success: true,
      accessToken: authData.session.access_token,
    });

    setSessionCookies(response.cookies, authData.session);

    return response;

  } catch (error: any) {
    log.error({ error: error.message }, 'Refresh error');
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
