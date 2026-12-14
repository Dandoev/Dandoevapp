// ============================================================
// Website sign-in cookies. The sign-in token lasts about an hour; the refresh token a week.
// Sign-in routes set both; the proxy (src/proxy.ts) renews the token when it has run out,
// so a signed-in page never starts failing after an hour.
// ============================================================
import type { NextResponse } from 'next/server';

type CookieJar = NextResponse['cookies'];
const secure = process.env.NODE_ENV === 'production';

export function setSessionCookies(cookies: CookieJar, s: { access_token: string; refresh_token?: string | null; expires_in?: number | null }) {
  cookies.set({ name: 'token', value: s.access_token, httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: s.expires_in ?? 3600 });
  if (s.refresh_token) {
    // lax (not strict), so following a link to the site from an email or WhatsApp keeps you signed in.
    cookies.set({ name: 'refreshToken', value: s.refresh_token, httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: 7 * 24 * 60 * 60 });
  }
}

export function clearSessionCookies(cookies: CookieJar) {
  cookies.set({ name: 'token', value: '', httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: 0 });
  cookies.set({ name: 'refreshToken', value: '', httpOnly: true, secure, sameSite: 'lax', path: '/', maxAge: 0 });
}

export const STAFF_ROLES = ['super_admin', 'finance_admin', 'compliance_officer', 'operations_admin'];
export const homeFor = (role: string | null | undefined) => (role && STAFF_ROLES.includes(role) ? '/admin' : '/dashboard');
