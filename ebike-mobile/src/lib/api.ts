import { supabase } from './supabase';
import { apiUrl, API_BASE } from './config';
import { userAgent } from './device';
import { Alert } from 'react-native';

let signingOutDeleted = false;
/** The account was deleted (by DandoEV, or at their request): sign out once and say why. */
async function signOutDeleted(message: string) {
  if (signingOutDeleted) return;
  signingOutDeleted = true;
  try {
    await supabase.auth.signOut({ scope: 'local' });
    Alert.alert('Your account has been deleted', message);
  } finally {
    setTimeout(() => { signingOutDeleted = false; }, 5000);
  }
}

export class ApiError extends Error {
  status: number;
  offline: boolean;
  /** Machine-readable reason from the server, e.g. "bvn_required". */
  code?: string;
  constructor(message: string, status: number, offline = false, code?: string) {
    super(message);
    this.status = status;
    this.offline = offline;
    this.code = code;
  }
}

async function accessToken(): Promise<string | null> {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

type Options = { method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'; body?: unknown; auth?: boolean; idempotent?: boolean };

/**
 * Calls the DandoEV backend. Throws ApiError with the server's message,
 * or with `offline: true` when the request never reached the server.
 */
export async function api<T = any>(path: string, opts: Options = {}): Promise<T> {
  // X-Kyc-Steps: 5 = KYC is five steps; guarantors are added last in the application
  // (bank → plan → guarantors → review), before submitting. 6 made them KYC step 6.
  const headers: Record<string, string> = { 'User-Agent': userAgent, 'X-Kyc-Steps': '5' };
  if (opts.auth !== false) {
    const token = await accessToken();
    if (!token) throw new ApiError('Your session has ended. Please sign in again.', 401);
    headers.Authorization = `Bearer ${token}`;
  }
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.idempotent) headers['Idempotency-Key'] = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  // The server can take up to a minute to answer after a quiet spell (it starts up again).
  // Reading is safe to repeat, so a GET waits longer and tries again before giving up; a change
  // (POST, PATCH, DELETE) is sent once, so it's never done twice.
  const isRead = (opts.method ?? 'GET') === 'GET';
  const timeouts = isRead ? [25_000, 45_000] : [45_000];
  let res: Response | null = null;
  let timedOut = false;
  for (let attempt = 0; attempt < timeouts.length && !res; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeouts[attempt]);
    try {
      res = await fetch(apiUrl(path), {
        method: opts.method ?? 'GET',
        headers,
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: controller.signal,
      });
      // Render answers 502/503 while the server is starting: worth one more try for a read.
      if (isRead && (res.status === 502 || res.status === 503) && attempt < timeouts.length - 1) {
        res = null;
        await new Promise(r => setTimeout(r, 2000));
      }
    } catch (e: any) {
      timedOut = e?.name === 'AbortError';
      if (attempt < timeouts.length - 1) await new Promise(r => setTimeout(r, 1500));
    } finally {
      clearTimeout(timer);
    }
  }
  if (!res) {
    // A time-out means we reached the network but DandoEV was slow: don't blame their connection.
    if (timedOut) throw new ApiError('DandoEV is taking longer than usual to respond. Pull down or tap Try again in a moment.', 0, false);
    throw new ApiError("We couldn't reach DandoEV. Check your connection and try again.", 0, true);
  }

  const json = await res.json().catch(() => ({}));
  if (res.status === 401 && json.code === 'ACCOUNT_DELETED') signOutDeleted(json.error);
  if (!res.ok) {
    const detail = Array.isArray(json.details) ? json.details[0]?.message : undefined;
    throw new ApiError(detail || json.error || json.message || `Something went wrong (HTTP ${res.status}). Please try again.`, res.status, false, json.code);
  }
  return json as T;
}

/** Turns a server-relative image path (e.g. "/bikes/x.jpg") into an absolute URL. */
export function assetUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  if (/^https?:\/\//.test(path)) return path;
  return `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
}

/** Multipart upload (photos as { uri, name, type }). Same errors as api(). */
export async function apiForm<T = any>(path: string, form: FormData): Promise<T> {
  const token = await accessToken();
  if (!token) throw new ApiError('Your session has ended. Please sign in again.', 401);
  let res: Response;
  try {
    res = await fetch(apiUrl(path), { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'User-Agent': userAgent }, body: form });
  } catch {
    throw new ApiError("We couldn't reach DandoEV. Check your connection and try again.", 0, true);
  }
  const json = await res.json().catch(() => ({}));
  if (res.status === 401 && json.code === 'ACCOUNT_DELETED') signOutDeleted(json.error);
  if (!res.ok) throw new ApiError(json.error || json.message || 'Something went wrong. Please try again.', res.status, false, json.code);
  return json as T;
}
