// ============================================================
// Bytid (formerly UVerify) — identity checks
// Docs: https://www.bytid.com/docs
//
//   Level 2  NIN + live selfie: a hosted liveness check (blink / head turn, anti-spoof),
//            then NIN lookup with a face match against that liveness session.
//            Both results are read server-side from Bytid, never from the browser.
//   Level 3  Address with phone location: a link the customer opens at home; it checks
//            the address exists and records where the phone is.
//
// One base URL; the key decides the environment (uvk_test_… sandbox, uvk_live_… live).
// Settings (Admin → Integrations, or env): BYTID_API_KEY, BYTID_WEBHOOK_SECRET.
// ============================================================
import crypto from 'crypto';
import logger from './logger';
import { getSetting } from './integration-settings';

const BASE_URL = 'https://api.bytid.com/v1';

export class BytidError extends Error {
  constructor(message: string, public readonly status: number, public readonly code?: string) {
    super(message);
    this.name = 'BytidError';
  }
}

export async function bytidConfig() {
  const apiKey = (await getSetting('BYTID_API_KEY')) || '';
  return {
    enabled: !!apiKey,
    apiKey,
    sandbox: !apiKey.startsWith('uvk_live_'),
  } as const;
}

async function bytidFetch<T>(method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
  const cfg = await bytidConfig();
  if (!cfg.enabled) throw new BytidError('Bytid is not configured', 503, 'not_configured');

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: { Authorization: `Bearer ${cfg.apiKey}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(30_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    success?: boolean;
    data?: T;
    error?: { code?: string; message?: string };
    request_id?: string;
  };
  if (!res.ok || json.success === false) {
    logger.warn({ status: res.status, path, code: json.error?.code, requestId: json.request_id }, 'Bytid request failed');
    throw new BytidError(json.error?.message || `Bytid request failed (HTTP ${res.status})`, res.status, json.error?.code);
  }
  return json.data as T;
}

/** References are letters, numbers and . _ : - only, up to 100 characters. */
export const bytidReference = (prefix: string, id: string) => `${prefix}_${id}`.replace(/[^A-Za-z0-9._:-]/g, '').slice(0, 100);

// ---------------- Liveness ----------------

export interface BytidLivenessSession {
  id: string;
  reference?: string;
  status: 'pending' | 'passed' | 'failed' | 'expired';
  live?: boolean;
  score?: number;
  reasons?: string[];
  attempts?: number;
  usable_for_face_match?: boolean;
  expires_at?: string;
  url?: string; // only on create
}

/** Start a hosted liveness check (30 minutes, 3 tries). Billed when created, refunded if not completed. */
export async function createLivenessSession(reference: string, redirectUrl: string): Promise<BytidLivenessSession> {
  return bytidFetch('POST', '/liveness/sessions', { reference, redirect_url: redirectUrl });
}

export async function getLivenessSession(id: string): Promise<BytidLivenessSession> {
  return bytidFetch('GET', `/liveness/sessions/${encodeURIComponent(id)}`);
}

// ---------------- NIN + face match ----------------

export interface BytidIdentityResult {
  id: string;
  status: 'verified' | 'not_found' | 'failed';
  message?: string;
  field_matches?: { first_name?: boolean | null; last_name?: boolean | null; date_of_birth?: boolean | null } | null;
  face_match?: { status: 'matched' | 'not_matched' | 'unavailable'; score?: number | null; liveness?: string } | null;
  data?: {
    first_name?: string;
    middle_name?: string;
    last_name?: string;
    full_name?: string;
    date_of_birth?: string;
  } | null;
  photo?: string | null; // base64, when include_photo is set
}

/** NIN lookup with a face match against a passed liveness session (single use). Billed. */
export async function verifyNinWithLiveness(input: {
  nin: string;
  livenessSessionId: string;
  reference: string;
  firstName?: string | null;
  lastName?: string | null;
  dob?: string | null; // YYYY-MM-DD
}): Promise<BytidIdentityResult> {
  return bytidFetch('POST', '/identity/nin/face-match', {
    id_number: input.nin,
    liveness_session_id: input.livenessSessionId,
    reference: input.reference,
    include_photo: true,
    ...(input.firstName ? { first_name: input.firstName } : {}),
    ...(input.lastName ? { last_name: input.lastName } : {}),
    ...(input.dob ? { dob: input.dob } : {}),
  });
}

/**
 * Decide a Level 2 result.
 *  clear     — NIN found and the live face matches the NIMC photo
 *  attention — the NIMC photo was unavailable (the ID card check then decides)
 *  block     — NIN not found, or the face doesn't match
 *  error     — the registry was down (customer can simply retry; not their fault)
 */
export function decideLevel2(result: Pick<BytidIdentityResult, 'status' | 'face_match'>, detailsMismatch: boolean): {
  status: 'clear' | 'attention' | 'block' | 'error';
  reason: string | null;
} {
  if (result.status === 'not_found') return { status: 'block', reason: 'nin_not_found' };
  if (result.status !== 'verified') return { status: 'error', reason: 'registry_unavailable' };
  const face = result.face_match?.status;
  if (face === 'not_matched') return { status: 'block', reason: 'face_not_matched' };
  if (face !== 'matched') return { status: 'attention', reason: 'face_match_unavailable' };
  // The live face matches the NIMC photo. A small name / date-of-birth difference is not sent to staff:
  // the name was already matched at Level 1, so the face match settles it.
  void detailsMismatch;
  return { status: 'clear', reason: null };
}

// ---------------- Address with phone location ----------------

export interface BytidAddressLink {
  id: string;
  reference?: string;
  status: string; // pending | completed | expired …
  result?: 'verified' | 'partial' | 'failed' | null;
  address_check?: { status?: string; score?: number } | null;
  place?: { formatted_address?: string; latitude?: number; longitude?: number } | null;
  location?: { distance_m?: number | null; accuracy_m?: number | null; latitude?: number; longitude?: number; captured_at?: string } | null;
  reasons?: string[];
  attempts?: number;
  expires_at?: string;
  completed_at?: string | null;
  url?: string; // only on create
}

/** A link (72 hours, 5 tries) the customer opens at home to confirm the address with their phone's location. Billed. */
export async function createAddressLink(input: {
  address: string;
  state: string;
  lga?: string | null;
  customerName: string;
  reference: string;
  redirectUrl: string;
}): Promise<BytidAddressLink> {
  return bytidFetch('POST', '/address/links', {
    address: input.address,
    state: input.state,
    ...(input.lga ? { lga: input.lga } : {}),
    customer_name: input.customerName,
    reference: input.reference,
    redirect_url: input.redirectUrl,
  });
}

export async function getAddressLink(id: string): Promise<BytidAddressLink> {
  return bytidFetch('GET', `/address/links/${encodeURIComponent(id)}`);
}

/**
 * Map a Bytid address link to our address verification status.
 * A "partial" result (address roughly right, or the phone some way off) is kept as verified
 * but flagged, so staff decide.
 */
export function mapAddressLink(link: Pick<BytidAddressLink, 'status' | 'result'>): {
  status: 'requested' | 'verified' | 'not_verified' | 'unable_to_verify';
  flagged: boolean;
} {
  const s = (link.status || '').toLowerCase();
  if (s === 'expired') return { status: 'unable_to_verify', flagged: false };
  if (s !== 'completed') return { status: 'requested', flagged: false };
  if (link.result === 'verified') return { status: 'verified', flagged: false };
  if (link.result === 'partial') return { status: 'verified', flagged: true };
  return { status: 'not_verified', flagged: false };
}

/** Pull the fields we keep from an address link. */
export function extractAddressLink(link: BytidAddressLink) {
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  return {
    taskStatus: [link.status, link.result].filter(Boolean).join(':') || null,
    agentLatitude: num(link.location?.latitude),
    agentLongitude: num(link.location?.longitude),
    distanceMeters: num(link.location?.distance_m),
    agentNotes: (link.reasons ?? []).map(String).slice(0, 20),
  };
}

// ---------------- Number lookups (no selfie): Level 1 and guarantors ----------------

export interface BytidLookupResult {
  id: string;
  status: 'verified' | 'not_found' | 'failed';
  message?: string;
  field_matches?: { first_name?: boolean | null; last_name?: boolean | null; date_of_birth?: boolean | null } | null;
  data?: {
    first_name?: string;
    middle_name?: string;
    last_name?: string;
    full_name?: string;
    date_of_birth?: string; // e.g. "15-Jan-1990"
    phone_number?: string;
    gender?: string;
  } | null;
}

/** NIN (POST /identity/nin) or BVN (POST /identity/bvn) lookup, compared with the name given. Billed. */
export async function lookupIdNumber(kind: 'nin' | 'bvn', input: {
  idNumber: string;
  reference: string;
  firstName?: string | null;
  lastName?: string | null;
}): Promise<BytidLookupResult> {
  return bytidFetch('POST', `/identity/${kind}`, {
    id_number: input.idNumber,
    reference: input.reference,
    ...(input.firstName ? { first_name: input.firstName } : {}),
    ...(input.lastName ? { last_name: input.lastName } : {}),
  });
}

const nameWords = (s: string | null | undefined) =>
  (s ?? '').toLowerCase().normalize('NFKD').replace(/[^a-z\s-]/g, ' ').split(/[\s-]+/).filter((w) => w.length >= 2);

/**
 * Does the record belong to this person? Bytid's own first/last name match, or (names are
 * often in a different order in Nigerian records) both the given first and last name appear
 * somewhere in the record's full name.
 */
export function lookupNameMatches(result: BytidLookupResult, firstName: string, lastName: string): boolean {
  if (result.status !== 'verified') return false;
  const fm = result.field_matches;
  if (fm?.first_name && fm?.last_name) return true;
  const d = result.data ?? {};
  const record = new Set(nameWords([d.full_name, d.first_name, d.middle_name, d.last_name].filter(Boolean).join(' ')));
  const first = nameWords(firstName);
  const last = nameWords(lastName);
  return first.some((w) => record.has(w)) && last.some((w) => record.has(w));
}

/** The record's name, for showing back to the customer ("JOHN ADEBAYO"). */
export function lookupFullName(result: BytidLookupResult): string | null {
  const d = result.data;
  if (!d) return null;
  return (d.full_name || [d.first_name, d.middle_name, d.last_name].filter(Boolean).join(' ')).trim() || null;
}

/** "15-Jan-1990" or "1990-01-15" → Date (UTC), or null. */
export function parseRecordDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (iso) return new Date(Date.UTC(+iso[1], +iso[2] - 1, +iso[3]));
  const m = /^(\d{1,2})[-\s/]([A-Za-z]{3})[A-Za-z]*[-\s/](\d{4})$/.exec(value.trim());
  if (!m) return null;
  const month = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'].indexOf(m[2].toLowerCase());
  return month < 0 ? null : new Date(Date.UTC(+m[3], month, +m[1]));
}

// ---------------- Document checks: ID card photo and proof of address ----------------

export type BytidIdDocumentType = 'nin_slip' | 'nin_card' | 'drivers_license' | 'voters_card' | 'passport';

export interface BytidDocumentResult {
  id: string;
  status: 'verified' | 'review' | 'rejected';
  reasons?: string[];
  document_type?: string;
  extracted?: { id_number?: string; first_name?: string; middle_name?: string; last_name?: string; date_of_birth?: string; expiry_date?: string } | null;
}

/** Reads an ID card photo, checks it isn't fake or expired, and checks the number with the registry. Billed. */
export async function verifyIdDocument(input: {
  frontImage: string; // base64
  documentType?: BytidIdDocumentType;
  livenessSessionId?: string | null;
  reference: string;
}): Promise<BytidDocumentResult> {
  return bytidFetch('POST', '/documents/verify', {
    front_image: input.frontImage,
    reference: input.reference.slice(0, 90),
    ...(input.documentType ? { document_type: input.documentType } : {}),
    ...(input.livenessSessionId ? { liveness_session_id: input.livenessSessionId } : {}),
  });
}

export interface BytidAddressDocumentResult {
  id: string;
  status: 'verified' | 'partial' | 'failed' | 'unreadable';
  reasons?: string[];
  checks?: { name_match?: boolean | null; address_match?: boolean | null; recency?: boolean | null } | null;
  extracted?: { document_type?: string; issuer?: string; name?: string; address?: string; issue_date?: string } | null;
}

/** Reads a utility bill / bank statement: recent, names this person, shows this address. Billed. */
export async function verifyAddressDocument(input: {
  frontImage: string; // base64
  address: string;
  state: string;
  name?: string | null;
  reference: string;
}): Promise<BytidAddressDocumentResult> {
  return bytidFetch('POST', '/address/documents', {
    front_image: input.frontImage,
    address: input.address,
    state: input.state,
    ...(input.name ? { name: input.name } : {}),
    reference: input.reference.slice(0, 100),
  });
}

// ---------------- Webhooks ----------------

/**
 * Bytid-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">,
 * keyed with the endpoint's signing secret (whsec_…). Older than 5 minutes is rejected.
 */
export async function verifyBytidSignature(rawBody: string, header: string | null, nowSeconds = Math.floor(Date.now() / 1000)): Promise<boolean> {
  const secret = await getSetting('BYTID_WEBHOOK_SECRET');
  if (!secret || !header) return false;
  const parts = Object.fromEntries(
    header.split(',').map((p) => {
      const i = p.indexOf('=');
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
    })
  );
  const t = Number(parts.t);
  const v1 = String(parts.v1 || '').toLowerCase();
  if (!Number.isFinite(t) || !/^[a-f0-9]{64}$/.test(v1) || Math.abs(nowSeconds - t) > 300) return false;
  const expected = crypto.createHmac('sha256', secret).update(`${t}.${rawBody}`).digest('hex');
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(v1));
}
