// ============================================================
// Dojah — selfie + NIN face check (KYC "Selfie & NIN" step). Docs: https://docs.dojah.io
//
// Used instead of Mono Prove as soon as both the App ID and secret key are saved in
// Admin → Integrations → Dojah. While either is empty, Mono Prove runs the step as before.
//
// The app takes the selfie; the server sends it to Dojah twice, at the same time:
//   POST /api/v1/kyc/nin/verify  { nin, selfie_image, threshold } → NIMC name/DOB + face match
//   POST /api/v1/ml/liveness     { image }                         → is it a live person
// Headers: AppId, Authorization (the secret key itself, not "Bearer …").
// Images are base64 without the "data:image/jpeg;base64," prefix.
// Dojah bills each call from a prepaid wallet: HTTP 402 means the wallet is empty.
// ============================================================
import { getSetting } from './integration-settings';

export class DojahError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
    this.name = 'DojahError';
  }
}

export interface DojahConfig {
  appId: string;
  secretKey: string;
  baseUrl: string;
  threshold: number;
}

/** Dojah's settings, or null while the App ID or secret key is missing (Mono Prove is used then). */
export async function dojahConfig(): Promise<DojahConfig | null> {
  const [appId, secretKey, env, threshold] = await Promise.all([
    getSetting('DOJAH_APP_ID'),
    getSetting('DOJAH_SECRET_KEY'),
    getSetting('DOJAH_ENVIRONMENT'),
    getSetting('DOJAH_SELFIE_THRESHOLD'),
  ]);
  if (!appId || !secretKey) return null;
  const t = Number(threshold);
  return {
    appId,
    secretKey,
    baseUrl: env?.toLowerCase() === 'sandbox' ? 'https://sandbox.dojah.io' : 'https://api.dojah.io',
    threshold: Number.isFinite(t) && t >= 50 && t <= 100 ? t : 90,
  };
}

export async function dojahEnabled(): Promise<boolean> {
  return (await dojahConfig()) !== null;
}

/** Base64 image without any data-URI prefix. */
export const stripDataUri = (image: string) => image.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '').trim();

async function post<T>(cfg: DojahConfig, path: string, body: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${cfg.baseUrl}${path}`, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json', AppId: cfg.appId, Authorization: cfg.secretKey },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(45_000),
    });
  } catch (error) {
    throw new DojahError(`Dojah could not be reached: ${(error as Error).message}`, 502);
  }
  const json = (await res.json().catch(() => ({}))) as { entity?: T; error?: string; message?: string };
  if (!res.ok || !json.entity) {
    throw new DojahError(json.error || json.message || `Dojah returned HTTP ${res.status}`, res.ok ? 502 : res.status);
  }
  return json.entity;
}

export interface DojahNinSelfie {
  nin?: string;
  firstname?: string;
  first_name?: string;
  middlename?: string;
  middle_name?: string;
  surname?: string;
  last_name?: string;
  birthdate?: string;
  date_of_birth?: string;
  gender?: string;
  photo?: string;
  selfie_verification?: { confidence_value?: number; match?: boolean };
}

/** Match a selfie to the photo NIMC holds for this NIN. */
export function verifyNinSelfie(cfg: DojahConfig, nin: string, selfieBase64: string) {
  return post<DojahNinSelfie>(cfg, '/api/v1/kyc/nin/verify', { nin, selfie_image: stripDataUri(selfieBase64), threshold: cfg.threshold });
}

export interface DojahLiveness {
  liveness?: { liveness_check?: boolean; liveness_probability?: number };
  face?: { face_detected?: boolean; multiface_detected?: boolean; message?: string };
}

/** Is the selfie a live person (not a photo of a photo or a screen)? */
export function checkLiveness(cfg: DojahConfig, selfieBase64: string) {
  return post<DojahLiveness>(cfg, '/api/v1/ml/liveness', { image: stripDataUri(selfieBase64) });
}

export type DojahDecision = {
  status: 'clear' | 'attention' | 'block' | 'error';
  reason: string | null;
};

/**
 * Our decision from Dojah's two answers. `liveness` is null when that call failed (the face
 * match still stands, so staff review it). `nameMatched` compares NIMC's name with the profile.
 */
export function decideDojah(input: {
  match: DojahNinSelfie | null;
  liveness: DojahLiveness | null;
  nameMatched: boolean | null;
}): DojahDecision {
  const { match, liveness } = input;
  if (liveness?.face && liveness.face.face_detected === false) return { status: 'block', reason: 'no_face' };
  if (liveness?.face?.multiface_detected) return { status: 'block', reason: 'multiple_faces' };
  if (liveness?.liveness && liveness.liveness.liveness_check === false) return { status: 'block', reason: 'liveness_failed' };
  if (!match?.selfie_verification) return { status: 'error', reason: 'check_failed' };
  if (match.selfie_verification.match !== true) return { status: 'block', reason: 'face_not_matched' };
  if (!liveness) return { status: 'attention', reason: 'liveness_unchecked' };
  if (input.nameMatched === false) return { status: 'attention', reason: 'name_mismatch' };
  return { status: 'clear', reason: null };
}

/** What a Dojah refusal (4xx) means for the rider. */
export function dojahRefusalReason(error: DojahError): string {
  if (/face|image|selfie|photo/i.test(error.message)) return 'no_face';
  if (error.status === 404 || /nin|not found|no record|invalid/i.test(error.message)) return 'nin_not_found';
  return 'check_failed';
}
