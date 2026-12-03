import * as SecureStore from 'expo-secure-store';
import { supabase } from './supabase';
import { apiUrl } from './config';
import { userAgent } from './device';

const ADMIN_ROLES = ['super_admin', 'finance_admin', 'compliance_officer', 'operations_admin'];
const REMEMBER_KEY = 'dandoev.rememberedUser';

export type SignInMethod = 'phone' | 'email';

/** The last account signed in on this phone, so returning customers only type their password. */
export type RememberedUser = { method: SignInMethod; identifier: string; firstName: string | null };

export async function rememberedUser(): Promise<RememberedUser | null> {
  try {
    const raw = await SecureStore.getItemAsync(REMEMBER_KEY);
    return raw ? (JSON.parse(raw) as RememberedUser) : null;
  } catch {
    return null;
  }
}

export async function rememberUser(user: RememberedUser) {
  await SecureStore.setItemAsync(REMEMBER_KEY, JSON.stringify(user)).catch(() => null);
}

export async function forgetUser() {
  await SecureStore.deleteItemAsync(REMEMBER_KEY).catch(() => null);
}

/** "+234 803 ••• 7790" */
export function maskedPhone(phone: string) {
  const d = phone.replace(/\D/g, '').replace(/^234/, '').replace(/^0/, '');
  return d.length === 10 ? `+234 ${d.slice(0, 3)} ••• ${d.slice(-4)}` : phone;
}

export type SignInResult = { ok: true } | { ok: false; error: string };

/**
 * Signs in with a phone number or email and password, blocks admin accounts
 * (they use the web dashboard), records the sign-in for account security and
 * remembers the account on this phone.
 */
export async function signIn(method: SignInMethod, identifier: string, password: string): Promise<SignInResult> {
  try {
    if (method === 'phone') {
      const res = await fetch(apiUrl('/api/auth/phone-signin'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': userAgent },
        body: JSON.stringify({ phone: identifier, password }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: json.error || 'Something went wrong. Please try again.' };
      const { error } = await supabase.auth.setSession(json.session);
      if (error) return { ok: false, error: error.message };
      // The server already recorded this sign-in.
    } else {
      const { data, error } = await supabase.auth.signInWithPassword({ email: identifier.trim(), password });
      if (error || !data.session) {
        return { ok: false, error: error?.message === 'Invalid login credentials' ? 'That email and password don’t match.' : error?.message ?? 'Could not sign in.' };
      }
      const { data: profile } = await supabase.from('users').select('role').eq('id', data.user.id).single();
      if (profile && ADMIN_ROLES.includes(profile.role)) {
        await supabase.auth.signOut();
        return { ok: false, error: 'Admin accounts can only sign in on the DandoEV web app.' };
      }
      fetch(apiUrl('/api/user/sign-in-event'), {
        method: 'POST',
        headers: { Authorization: `Bearer ${data.session.access_token}`, 'User-Agent': userAgent },
      }).catch(() => null);
    }

    const { data: { user } } = await supabase.auth.getUser();
    await rememberUser({
      method,
      identifier: method === 'phone' ? identifier.trim() : identifier.trim().toLowerCase(),
      firstName: (user?.user_metadata?.firstName as string | undefined) ?? null,
    });
    return { ok: true };
  } catch {
    return { ok: false, error: "We couldn't reach DandoEV. Check your connection and try again." };
  }
}
