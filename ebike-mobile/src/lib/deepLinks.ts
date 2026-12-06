import { supabase } from './supabase';

/**
 * Where Supabase sends the customer after they tap the reset link in the email.
 * Add this exact URL to Supabase → Authentication → URL Configuration → Redirect URLs.
 */
export const RESET_REDIRECT = 'dandoev://reset-password';

export type LinkResult =
  | { kind: 'recovery'; email: string | null }
  | { kind: 'error'; message: string }
  | null;

/** Values from both the query string and the #fragment (Supabase uses the fragment). */
function params(url: string): Record<string, string> {
  const out: Record<string, string> = {};
  const parts = [url.split('?')[1]?.split('#')[0], url.split('#')[1]].filter(Boolean) as string[];
  for (const part of parts) {
    for (const pair of part.split('&')) {
      const [k, v = ''] = pair.split('=');
      if (k) out[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' '));
    }
  }
  return out;
}

/**
 * Handles a dandoev:// link. For a password-reset link, signs in with the
 * tokens it carries so the new password can be set in the app.
 */
export async function handleAuthLink(url: string | null): Promise<LinkResult> {
  if (!url || !url.startsWith('dandoev://')) return null;
  const p = params(url);

  if (p.error || p.error_description) {
    return { kind: 'error', message: p.error_description || 'This link is no longer valid. Ask for a new one.' };
  }

  try {
    if (p.access_token && p.refresh_token) {
      const { data, error } = await supabase.auth.setSession({ access_token: p.access_token, refresh_token: p.refresh_token });
      if (error) throw error;
      if (p.type === 'recovery' || url.includes('reset-password')) return { kind: 'recovery', email: data.user?.email ?? null };
      return null;
    }
    if (p.code) {
      const { data, error } = await supabase.auth.exchangeCodeForSession(p.code);
      if (error) throw error;
      if (url.includes('reset-password')) return { kind: 'recovery', email: data.user?.email ?? null };
    }
  } catch (e: any) {
    return { kind: 'error', message: e?.message?.includes('expired') ? 'This link has expired. Ask for a new one.' : 'This link is no longer valid. Ask for a new one.' };
  }
  return null;
}
