// ============================================================
// YouVerify — Level 3 physical address verification (field agent visit)
// Docs: https://doc.youverify.co
//
// Flow:
//   1. Create a "candidate" from the customer's verified BVN or NIN (YouVerify pulls
//      their name and photo from the identity record so the agent knows who to look for).
//   2. Request an address verification for that candidate.
//   3. An agent visits; YouVerify sends `address.verification.completed` to our webhook.
//      The result can also be fetched with GET /v2/api/addresses/{id}.
//
// Settings (Admin → Integrations, or env): YOUVERIFY_SECRET_KEY, YOUVERIFY_ENVIRONMENT.
// ============================================================
import crypto from 'crypto';
import logger from './logger';
import { getSetting } from './integration-settings';

export class YouVerifyError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = 'YouVerifyError';
  }
}

export async function youverifyConfig() {
  const secretKey = await getSetting('YOUVERIFY_SECRET_KEY');
  const environment = (await getSetting('YOUVERIFY_ENVIRONMENT')) === 'production' ? 'production' : 'sandbox';
  return {
    enabled: !!secretKey,
    secretKey: secretKey || '',
    environment,
    baseUrl: environment === 'production' ? 'https://api.youverify.co' : 'https://api.sandbox.youverify.co',
  } as const;
}

async function yvFetch<T>(method: 'GET' | 'POST', path: string, body?: object): Promise<T> {
  const cfg = await youverifyConfig();
  if (!cfg.enabled) throw new YouVerifyError('YouVerify is not configured', 503);

  const res = await fetch(`${cfg.baseUrl}${path}`, {
    method,
    headers: { token: cfg.secretKey, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(20_000),
  });

  const json = (await res.json().catch(() => ({}))) as { success?: boolean; message?: string; data?: T };
  if (!res.ok || json.success === false) {
    logger.warn({ status: res.status, path, message: json.message }, 'YouVerify request failed');
    throw new YouVerifyError(json.message || `YouVerify request failed (HTTP ${res.status})`, res.status);
  }
  return json.data as T;
}

/** Create a candidate from a verified identity number. Requires the customer's consent. */
export async function createCandidateFromIdentity(type: 'bvn' | 'nin', idNumber: string): Promise<{ id: string }> {
  return yvFetch('POST', '/v2/api/addresses/candidates/identity', { type, idNumber, subjectConsent: true });
}

/** Fallback: create a candidate from profile details and a photo URL (e.g. their verified selfie). */
export async function createCandidateFromForm(input: {
  firstName: string;
  lastName: string;
  mobile: string;
  image: string;
  email?: string | null;
  dateOfBirth?: string | null;
}): Promise<{ id: string }> {
  return yvFetch('POST', '/v2/api/addresses/candidates', {
    firstName: input.firstName,
    lastName: input.lastName,
    mobile: input.mobile,
    image: input.image,
    ...(input.email ? { email: input.email } : {}),
    ...(input.dateOfBirth ? { dateOfBirth: input.dateOfBirth } : {}),
  });
}

export interface AddressInput {
  flatNumber?: string | null;
  buildingNumber: string;
  street: string;
  landmark: string;
  city: string;
  lga?: string | null;
  state: string;
}

/** Ask YouVerify to send an agent to the address. */
export async function requestAddressVerification(
  candidateId: string,
  address: AddressInput,
  metadata: Record<string, string>
): Promise<{ id: string; referenceId?: string; status?: string; taskStatus?: string }> {
  return yvFetch('POST', '/v2/api/addresses/individual/request', {
    candidateId,
    subjectConsent: true,
    address: {
      buildingNumber: address.buildingNumber,
      street: address.street,
      landmark: address.landmark,
      city: address.city,
      state: address.state,
      ...(address.flatNumber ? { flatNumber: address.flatNumber } : {}),
      ...(address.lga ? { lga: address.lga } : {}),
    },
    description: 'DandoEv e-bike financing — please confirm the applicant lives at this address.',
    metadata,
  });
}

/** Fetch the full report for an address verification. */
export async function getAddressVerification(id: string): Promise<YouVerifyAddressReport> {
  return yvFetch('GET', `/v2/api/addresses/${encodeURIComponent(id)}`);
}

export interface YouVerifyAddressReport {
  id?: string;
  referenceId?: string;
  verificationId?: string;
  status?: string;
  taskStatus?: string;
  isFlagged?: boolean;
  notes?: ({ note?: string } | string)[];
  agentSubmittedLatitude?: number | string;
  agentSubmittedLongitude?: number | string;
  submissionDistanceInMeters?: number | string;
  downloadUrl?: string;
  address?: { latlong?: { lat?: number | string; lon?: number | string } };
}

/**
 * Map YouVerify's status values to ours. Their docs use several spellings
 * (VERIFIED / NOT_VERIFIED / UNABLE_TO_VERIFY, Verified / Unverified / Rejected …),
 * so anything unrecognised stays "requested" and is logged.
 */
export function mapAddressStatus(
  taskStatus?: string | null,
  status?: string | null
): 'requested' | 'verified' | 'not_verified' | 'unable_to_verify' | 'cancelled' {
  const t = (taskStatus || '').toUpperCase().replace(/[\s-]+/g, '_');
  const s = (status || '').toLowerCase();
  if (['VERIFIED', 'CONFIRMED'].includes(t)) return 'verified';
  if (['NOT_VERIFIED', 'UNVERIFIED', 'MISMATCH', 'REJECTED', 'FAILED'].includes(t)) return 'not_verified';
  if (['UNABLE_TO_VERIFY', 'UNVERIFIABLE'].includes(t)) return 'unable_to_verify';
  if (s === 'cancelled' || s === 'canceled' || t === 'CANCELLED' || t === 'CANCELED') return 'cancelled';
  return 'requested';
}

/** Verify a YouVerify webhook: x-yv-signature = hex HMAC-SHA256 of the raw body, keyed with the secret key. */
export async function verifyYouVerifySignature(rawBody: string, signature: string | null): Promise<boolean> {
  const cfg = await youverifyConfig();
  if (!cfg.enabled || !signature) return false;
  const expected = crypto.createHmac('sha256', cfg.secretKey).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(signature.trim().toLowerCase());
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const toNumber = (v: number | string | undefined | null) => {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

/** Pull the fields we keep from a report or webhook body. */
export function extractReport(r: YouVerifyAddressReport) {
  return {
    taskStatus: r.taskStatus ?? null,
    isFlagged: !!r.isFlagged,
    agentLatitude: toNumber(r.agentSubmittedLatitude) ?? toNumber(r.address?.latlong?.lat),
    agentLongitude: toNumber(r.agentSubmittedLongitude) ?? toNumber(r.address?.latlong?.lon),
    distanceMeters: toNumber(r.submissionDistanceInMeters),
    agentNotes: (r.notes ?? [])
      .map((n) => (typeof n === 'string' ? n : n?.note || ''))
      .filter(Boolean)
      .slice(0, 20),
    reportUrl: r.downloadUrl ?? null,
  };
}
