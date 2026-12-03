// ============================================================
// Next.js Edge Middleware
// - Security headers on all responses
// - Request ID injection
// ============================================================
import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export function proxy(request: NextRequest) {
  const requestId = request.headers.get('x-request-id') || crypto.randomUUID();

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
  const protectedRoutes = ['/bnpl', '/checkout', '/dashboard', '/admin', '/receipts'];
  
  const isProtected = protectedRoutes.some(route => pathname.startsWith(route));
  const token = request.cookies.get('token')?.value;
  const refreshToken = request.cookies.get('refreshToken')?.value;

  if (isProtected && !token && !refreshToken) {
    // Redirect to signin with return URL
    const url = new URL('/auth/signin', request.url);
    url.searchParams.set('redirect', pathname);
    return NextResponse.redirect(url);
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
      // Smile ID (Level 2 selfie check) loads its hosted widget from usesmileid.com and
      // submits to smileidentity.com. Its exact domains aren't documented: if the browser
      // console reports a blocked Smile ID request, add that domain here.
      // Bytid (Level 2 live selfie, Level 3 address check) runs on its own hosted pages, which
      // we link to, so it needs nothing here.
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://maps.googleapis.com https://maps.gstatic.com https://cdn.usesmileid.com https://*.usesmileid.com; " +
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://cdn.usesmileid.com https://*.usesmileid.com; " +
      "img-src 'self' data: blob: https:; " +
      "font-src 'self' data: https://fonts.gstatic.com https://*.usesmileid.com; " +
      "media-src 'self' blob: mediastream:; " +
      "frame-src 'self' https://*.usesmileid.com https://*.smileidentity.com; " +
      "connect-src 'self' https://api.paystack.co https://maps.googleapis.com https://*.googleapis.com https://*.gstatic.com " +
      "https://*.usesmileid.com https://api.smileidentity.com https://testapi.smileidentity.com https://*.smileidentity.com; " +
      "worker-src 'self' blob:"
  );
  response.headers.set(
    'Permissions-Policy',
    // Camera is allowed only for this site and Smile ID's selfie widget.
    'camera=(self "https://cdn.usesmileid.com" "https://*.usesmileid.com" "https://*.smileidentity.com"), microphone=(), geolocation=(self), payment=(self)'
  );

  return response;
}

export const config = {
  matcher: [
    // Match all API routes and pages, skip static files and Next.js internals
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)',
  ],
};
