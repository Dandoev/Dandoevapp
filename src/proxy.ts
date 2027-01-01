// ============================================================
// Next.js Edge Middleware
// - Security headers on all responses
// - Request ID injection
// - Website sign-in kept alive: when the hour-long sign-in token has run out (or is about
//   to) and the week-long refresh token is there, a new one is fetched before the page or
//   API runs, so signed-in pages never start failing after an hour.
// ============================================================
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

type Renewed = { access_token: string; refresh_token?: string; expires_in?: number };

/** Seconds left on a sign-in token (read only, not verified: the API checks it properly). */
function secondsLeft(token: string): number {
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const { exp } = JSON.parse(atob(part + '='.repeat((4 - (part.length % 4)) % 4)));
    return typeof exp === 'number' ? exp - Date.now() / 1000 : 0;
  } catch {
    return 0;
  }
}

async function renewSession(refreshToken: string): Promise<Renewed | null | 'error'> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return 'error';
  try {
    const res = await fetch(`${url.replace(/\/+$/, '')}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: { apikey: key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token: refreshToken }),
      signal: AbortSignal.timeout(5000),
    });
    if (res.status === 400 || res.status === 401) return null; // refresh token no longer valid: signed out
    if (!res.ok) return 'error';
    const data = (await res.json()) as Renewed;
    return data.access_token ? data : 'error';
  } catch {
    return 'error';
  }
}

const AUTH_ROUTES = ['/api/auth/signin', '/api/auth/signout', '/api/auth/refresh', '/api/auth/phone-signin', '/api/auth/signup'];
const secure = process.env.NODE_ENV === 'production';

export async function proxy(request: NextRequest) {
  const requestId = request.headers.get('x-request-id') || crypto.randomUUID();

  // ---- Keep the website sign-in alive ----
  let renewed: Renewed | null = null;
  let signedOut = false;
  const current = request.cookies.get('token')?.value;
  const refresh = request.cookies.get('refreshToken')?.value;
  const isAuthRoute = AUTH_ROUTES.some((r) => request.nextUrl.pathname.startsWith(r));
  if (refresh && !isAuthRoute && !request.headers.get('authorization') && (!current || secondsLeft(current) < 60)) {
    const r = await renewSession(refresh);
    if (r === null) {
      signedOut = true;
      request.cookies.delete('token');
      request.cookies.delete('refreshToken');
    } else if (r !== 'error') {
      renewed = r;
      request.cookies.set('token', r.access_token);
    }
  }

  const response = NextResponse.next({
    request: {
      headers: new Headers({
        ...Object.fromEntries(request.headers),
        'x-request-id': requestId,
      }),
    },
  });

  // ---- Route Guarding ----
  const { pathname } = request.nextUrl;
  const protectedRoutes = ['/checkout', '/dashboard', '/admin', '/receipts'];
  
  const isProtected = protectedRoutes.some(route => pathname.startsWith(route));
  const token = request.cookies.get('token')?.value;
  const refreshToken = request.cookies.get('refreshToken')?.value;

  const withSession = (res: NextResponse) => {
    if (renewed) {
      res.cookies.set({ name: 'token', value: renewed.access_token, httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: renewed.expires_in ?? 3600 });
      if (renewed.refresh_token) res.cookies.set({ name: 'refreshToken', value: renewed.refresh_token, httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: 7 * 24 * 60 * 60 });
    } else if (signedOut) {
      res.cookies.set({ name: 'token', value: '', path: '/', maxAge: 0 });
      res.cookies.set({ name: 'refreshToken', value: '', path: '/', maxAge: 0 });
    }
    return res;
  };

  // The old website application pages: applying is now done in the app.
  if (pathname.startsWith('/bnpl/') && !pathname.startsWith('/bnpl/continue')) {
    return withSession(NextResponse.redirect(new URL('/bikes', request.url)));
  }

  if (isProtected && !token && !refreshToken) {
    // Redirect to signin with return URL
    const url = new URL('/auth/signin', request.url);
    url.searchParams.set('redirect', pathname + request.nextUrl.search);
    return withSession(NextResponse.redirect(url));
  }

  // ---- Security Headers ----
  response.headers.set('X-Request-ID', requestId);
  response.headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('X-Frame-Options', 'DENY');
  response.headers.set('X-XSS-Protection', '1; mode=block');
  response.headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  response.headers.set(
    'Content-Security-Policy',
    "default-src 'self'; " +
      // Google Maps (admin Fleet Map) loads scripts, styles, fonts and data from Google.
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://maps.googleapis.com https://maps.gstatic.com; " +
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
      "img-src 'self' data: blob: https:; " +
      "font-src 'self' data: https://fonts.gstatic.com; " +
      "media-src 'self' blob: mediastream: https://*.supabase.co; " +
      "frame-src 'self' https://prove.mono.co https://connect.mono.co; " +
      "connect-src 'self' https://api.paystack.co https://api.withmono.com https://maps.googleapis.com https://*.googleapis.com https://*.gstatic.com; " +
      "worker-src 'self' blob:"
  );
  response.headers.set(
    'Permissions-Policy',
    'camera=(self), microphone=(), geolocation=(self), payment=(self)'
  );

  return withSession(response);
}

export const config = {
  matcher: [
    // Match all API routes and pages, skip static files and Next.js internals
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
