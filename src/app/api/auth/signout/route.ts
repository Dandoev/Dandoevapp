import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { clearSessionCookies } from '@/lib/web-session';
import logger from '@/lib/logger';

/**
 * POST /api/auth/signout — sign out of the website. The cookies are cleared straight away;
 * ending the session at Supabase happens in the background so the page doesn't wait for it.
 */
export async function POST(req: NextRequest) {
  const accessToken = req.cookies.get('token')?.value;
  if (accessToken) {
    supabaseAdmin.auth.admin.signOut(accessToken).catch((error) => logger.warn({ error: (error as Error).message }, 'Supabase sign-out failed'));
  }
  const response = NextResponse.json({ success: true, message: 'Signed out' }, { headers: { 'Cache-Control': 'no-store' } });
  clearSessionCookies(response.cookies);
  return response;
}
