// ============================================================
// Smile ID — Biometric KYC (Level 2: NIN + liveness + face match against the NIMC photo)
// Docs: https://docs.usesmileid.com
//
// Flow:
//   1. Server mints a 15-minute session token (POST /v3/token), binding the customer's
//      NIN, name and consent to it — the browser never sees our API key.
//   2. The hosted Web SDK (cdn.usesmileid.com) takes the live selfie and submits the job.
//   3. Smile sends the verdict to our webhook (/api/webhooks/smileid). The browser's
//      "done" event is NOT the verdict.
//
// Env: SMILE_ID_PARTNER_ID, SMILE_ID_API_KEY, SMILE_ID_ENVIRONMENT (sandbox | production),
//      NEXT_PUBLIC_APP_URL (used to build the webhook URL).
// ============================================================
import crypto from 'crypto';
import logger from './logger';
import { getSetting } from './integration-settings';

export type SmileIdType = 'NIN_V2' | 'V_NIN' | 'NIN_SLIP';

export const SMILE_ID_TYPES: Record<SmileIdType, { label: string; pattern: RegExp }> = {
  NIN_V2: { label: 'NIN', pattern: /^\d{11}$/ },
  V_NIN: { label: 'Virtual NIN (vNIN)', pattern: /^[a-zA-Z0-9]{16}$/ },
  NIN_SLIP: { label: 'NIN slip number', pattern: /^\d{11}$/ },
};

export async function smileConfig() {
  const partnerId = await getSetting('SMILE_ID_PARTNER_ID');
  const apiKey = await getSetting('SMILE_ID_API_KEY');
  const environment = (await getSetting('SMILE_ID_ENVIRONMENT')) === 'production' ? 'production' : 'sandbox';
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
  return {
    enabled: !!(partnerId && apiKey),
    partnerId: partnerId || '',
    apiKey: apiKey || '',
    environment,
    baseUrl: environment === 'production' ? 'https://api.smileidentity.com' : 'https://testapi.smileidentity.com',
    callbackUrl: appUrl ? `${appUrl}/api/webhooks/smileid` : '',
  } as const;
}

export class SmileIdError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = 'SmileIdError';
  }
}

/**
 * Mint a session token for the hosted Web SDK. The customer's ID details and consent
 * are bound to the token, so they can't be swapped in the browser.
 */
export async function createBiometricKycToken(input: {
  userId: string;
  jobId: string;
  idType: SmileIdType;
  idNumber: string;
  givenNames: string;
  lastName: string;
  email?: string | null;
  phoneNumber?: string | null; // E.164, e.g. +2348012345678
  privacyPolicyUrl: string;
}): Promise<string> {
  const cfg = await smileConfig();
  if (!cfg.enabled) throw new SmileIdError('Smile ID is not configured', 503);
  if (!cfg.callbackUrl) throw new SmileIdError('NEXT_PUBLIC_APP_URL is not set, so Smile ID cannot reach our webhook', 503);

  const payload = {
    country: 'NG',
    id_type: input.idType,
    id_number: input.idNumber,
    given_names: input.givenNames,
    last_name: input.lastName,
    ...(input.email ? { email: input.email } : {}),
    ...(input.phoneNumber ? { phone_number: input.phoneNumber } : {}),
    callback_url: cfg.callbackUrl,
    consent: {
      granted: true,
      granted_at: new Date().toISOString(),
      notice_language: 'en',
      notice_privacy_policy_url: input.privacyPolicyUrl,
    },
  };

  // The endpoint only accepts multipart/form-data; nested objects are sent as JSON text.
  const form = new FormData();
  form.set('product', 'biometric_kyc');
  form.set('user_id', input.userId);
  form.set('partner_params', JSON.stringify({ job_id: input.jobId, user_id: input.userId }));
  form.set('payload', JSON.stringify(payload));

  const res = await fetch(`${cfg.baseUrl}/v3/token`, {
    method: 'POST',
    headers: { 'smileid-partner-id': cfg.partnerId, 'smileid-api-key': cfg.apiKey },
    body: form,
    signal: AbortSignal.timeout(20_000),
  });

  const body = (await res.json().catch(() => ({}))) as { token?: string; message?: string; error?: string };
  if (!res.ok || !body.token) {
    logger.error({ status: res.status, message: body.message || body.error }, 'Smile ID token request failed');
    throw new SmileIdError(body.message || body.error || `Smile ID token request failed (HTTP ${res.status})`, res.status);
  }
  return body.token;
}

/**
 * Verify a Smile ID webhook. Signature = Base64(HMAC-SHA256(apiKey, timestamp + partnerId + "sid_request")).
 * Rejects timestamps older than `maxAgeMs` to stop replayed webhooks.
 */
export async function verifySmileWebhookSignature(
  signature: string | null,
  timestamp: string | null,
  maxAgeMs = 24 * 60 * 60 * 1000
): Promise<boolean> {
  const cfg = await smileConfig();
  if (!cfg.enabled || !signature || !timestamp) return false;

  const ts = Date.parse(timestamp);
  if (!Number.isNaN(ts) && Math.abs(Date.now() - ts) > maxAgeMs) return false;

  // Support key rotation: SMILE_ID_API_KEY may hold several keys separated by commas.
  for (const key of cfg.apiKey.split(',').map((k) => k.trim()).filter(Boolean)) {
    const expected = crypto.createHmac('sha256', key).update(timestamp + cfg.partnerId + 'sid_request').digest('base64');
    const a = Buffer.from(expected);
    const b = Buffer.from(signature);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  }
  return false;
}

/** The parts of the Biometric KYC webhook we use. */
export interface SmileBiometricKycWebhook {
  status?: 'clear' | 'attention' | 'block' | 'error';
  reason?: string | null;
  message?: string;
  product?: string;
  completed_at?: string;
  job_id?: string;
  partner_params?: { job_id?: string; user_id?: string; job_type?: number | string };
  image_links?: { selfie_image?: string | null };
  id_fields?: {
    first_name?: string;
    other_names?: string;
    last_name?: string;
    full_name?: string;
    id_number?: string;
    date_of_birth?: string;
  };
}
