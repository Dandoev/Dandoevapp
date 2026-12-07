import { supabase } from './supabase';
import { apiUrl, API_BASE } from './config';
import { userAgent } from './device';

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
  // X-Kyc-Steps: this build has guarantors as KYC step 6 (older builds add them when applying).
  const headers: Record<string, string> = { 'User-Agent': userAgent, 'X-Kyc-Steps': '6' };
  if (opts.auth !== false) {
    const token = await accessToken();
    if (!token) throw new ApiError('Your session has ended. Please sign in again.', 401);
    headers.Authorization = `Bearer ${token}`;
  }
  if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
  if (opts.idempotent) headers['Idempotency-Key'] = `${Date.now()}-${Math.random().toString(36).slice(2)}`;

  let res: Response;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    res = await fetch(apiUrl(path), {
      method: opts.method ?? 'GET',
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
    });
  } catch (e: any) {
    if (e?.name === 'AbortError') {
      throw new ApiError('Request timed out. Please check your connection and try again.', 0, true);
    }
    throw new ApiError("We couldn't reach DandoEV. Check your connection and try again.", 0, true);
  } finally {
    clearTimeout(timer);
  }

  const json = await res.json().catch(() => ({}));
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
  if (!res.ok) throw new ApiError(json.error || json.message || 'Something went wrong. Please try again.', res.status, false, json.code);
  return json as T;
}
