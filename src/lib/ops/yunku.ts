// ============================================================
// Yunku battery-swap cabinets: the signed HTTPS client and the pure parts of the API.
// (Staff keys: Admin → Integrations → Yunku swap cabinets.)
//
//   request   POST multipart, headers appId / timeStamp / sign
//             sign = base64(md5("appId=…&apiKey=…&timeStamp=…&" + params sorted "k=v&k=v"))
//   reply     { code: 200 | 0 | 1xxx, msg (Chinese, never shown), data }
//   callbacks form posts to /api/webhooks/yunku/*, signed with Yunku's RSA key
//
// Yunku is given a made-up rider id and number, never the rider's name or phone.
// ============================================================
import crypto from 'crypto';
import net from 'net';
import { getSetting } from '../integration-settings';

// Yunku's server has an IPv6 and an IPv4 address and takes about 400 ms to answer from here.
// Node gives each address 250 ms by default, then reports the call as failed.
if (net.getDefaultAutoSelectFamilyAttemptTimeout() < 2500) net.setDefaultAutoSelectFamilyAttemptTimeout(2500);

export const YUNKU_DEFAULT_URL = 'https://ebikeleaseapi.gzyunku.net/ebike-lease-api';

export interface YunkuConfig { appId: string; appKey: string; baseUrl: string; publicKey: string | null }

/** Null until staff have saved the app ID and key. */
export async function yunkuConfig(): Promise<YunkuConfig | null> {
  const [appId, appKey, baseUrl, publicKey] = await Promise.all(['YUNKU_APP_ID', 'YUNKU_APP_KEY', 'YUNKU_BASE_URL', 'YUNKU_PUBLIC_KEY'].map(getSetting));
  if (!appId || !appKey) return null;
  return { appId, appKey, baseUrl: (baseUrl || YUNKU_DEFAULT_URL).replace(/\/+$/, ''), publicKey: publicKey ?? null };
}

export class YunkuError extends Error {
  /** `unsure`: no answer came back, so the cabinet may or may not have acted. */
  constructor(message: string, public code: number, public unsure = false) {
    super(message);
  }
}

export type YunkuParams = Record<string, string | number | null | undefined>;

export function yunkuSign(appId: string, appKey: string, timeStamp: string, params: Record<string, string>): string {
  const body = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&');
  return crypto.createHash('md5').update(`appId=${appId}&apiKey=${appKey}&timeStamp=${timeStamp}&${body}`, 'utf8').digest('base64');
}

// The live status list may be asked for once a second at most; more is answered with timeouts.
let nextStatusCall = 0;
async function statusTurn() {
  const now = Date.now();
  const at = Math.max(now, nextStatusCall);
  nextStatusCall = at + 1100;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
}

export async function yunkuCall<T = unknown>(path: string, params: YunkuParams = {}, timeoutMs = 12_000): Promise<T> {
  const cfg = await yunkuConfig();
  if (!cfg) throw new YunkuError('The Yunku app ID and key are not saved yet.', -1);
  if (path.endsWith('deviceSelectList')) await statusTurn();
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') clean[k] = String(v);
  const timeStamp = String(Math.floor(Date.now() / 1000));
  const form = new FormData();
  for (const [k, v] of Object.entries(clean)) form.append(k, v);
  let body: { code?: number | string; msg?: string; data?: T } & Record<string, unknown>;
  try {
    const res = await fetch(`${cfg.baseUrl}/v1/serviceApi/${path}`, {
      method: 'POST', headers: { appId: cfg.appId, timeStamp, sign: yunkuSign(cfg.appId, cfg.appKey, timeStamp, clean) },
      body: form, signal: AbortSignal.timeout(timeoutMs),
    });
    body = await res.json();
  } catch (e) {
    throw new YunkuError(`No answer from Yunku (${(e as Error).name})`, -2, true);
  }
  const code = Number(body.code);
  if (code !== 200) throw new YunkuError(yunkuReason(code, body.msg), code, code === 9999);
  // Some calls answer beside `data` instead of inside it.
  return (body.data ?? body) as T;
}

/** For staff and logs. */
function yunkuReason(code: number, msg?: string): string {
  if (code === 1000 || code === 1001) return 'Yunku does not recognise the app ID.';
  if (code === 1011 || code === 1012) return "Yunku refused the request time: check the server's clock.";
  if (code === 1030 || code === 1031) return 'Yunku refused the signature: check the app key.';
  return `Yunku refused the request (${code})${msg ? `: ${msg}` : ''}`;
}

// ---- Who a rider is to Yunku ----

/** The same made-up id and 11-digit number for a rider every time (Yunku needs both, and needs them unique). */
export function yunkuUser(userId: string): { openId: string; phone: string } {
  const h = crypto.createHash('sha256').update(`dandoev-yunku:${userId}`).digest('hex');
  return { openId: `dnd${h.slice(0, 24)}`, phone: `1${(BigInt(`0x${h.slice(24, 48)}`) % BigInt(10_000_000_000)).toString().padStart(10, '0')}` };
}

// ---- Callbacks ----

/** Yunku's SHA256withRSA signature over the sorted, non-empty fields. */
export function verifyYunkuCallback(fields: Record<string, string>, publicKey: string): boolean {
  const sign = fields.sign;
  if (!sign) return false;
  const content = Object.keys(fields).filter((k) => k !== 'sign' && k !== 'sign_type' && fields[k] !== '').sort().map((k) => `${k}=${fields[k]}`).join('&');
  try {
    const der = Buffer.from(publicKey.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, ''), 'base64');
    const key = crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
    // A "+" in base64 arrives as a space if the sender didn't escape it.
    return crypto.verify('RSA-SHA256', Buffer.from(content, 'utf8'), key, Buffer.from(sign.replace(/ /g, '+'), 'base64'));
  } catch {
    return false;
  }
}

/** The secret part of a callback address, so only Yunku (who we gave it to) can call it. */
export function callbackToken(appKey: string, purpose: string): string {
  return crypto.createHmac('sha256', appKey).update(`yunku-callback:${purpose}`).digest('hex').slice(0, 40);
}

export function tokenMatches(given: string, wanted: string): boolean {
  const a = Buffer.from(given), b = Buffer.from(wanted);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const int = (v: unknown): number | null => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Math.trunc(Number(v)));
const text = (v: unknown): string | null => (v == null || String(v).trim() === '' ? null : String(v).trim());

export interface SwapReport {
  finishResult: number | null; returnDoor: number | null; returnedSerial: string | null; returnedSoc: number | null;
  collectDoor: number | null; issuedSerial: string | null; issuedSoc: number | null;
}

/** A swap record or callback, in our words. */
export function swapReport(r: Record<string, unknown>): SwapReport {
  const soc = (v: unknown) => { const n = int(v); return n == null || n < 0 || n > 100 ? null : n; };
  return {
    finishResult: int(r.finishResult) || null,
    returnDoor: int(r.emptyPort) || null, returnedSerial: text(r.emptyBattery)?.toUpperCase() ?? null, returnedSoc: soc(r.emptyBatSoc),
    collectDoor: int(r.fullPort) || null, issuedSerial: text(r.fullBattery)?.toUpperCase() ?? null, issuedSoc: soc(r.fullBatSoc),
  };
}

export type Outcome = { ok: true } | { ok: false; reason: string; incident: boolean };

/** What the cabinet's final result means for the rider. `incident`: a battery may be on the wrong side, so staff look. */
export function swapOutcome(finishResult: number): Outcome {
  switch (finishResult) {
    case 25: case 26: return { ok: true };
    case 20: return { ok: false, reason: "The return door didn't open. You haven't been charged. Try again, or use another station.", incident: true };
    case 21: return { ok: false, reason: "The cabinet didn't see a battery go in, so it stopped the swap. You haven't been charged.", incident: false };
    case 22: return { ok: false, reason: "That isn't the battery we have on record for your bike. You haven't been charged. Call DandoEv.", incident: true };
    case 23: return { ok: false, reason: "The cabinet couldn't read your battery. You haven't been charged. Call DandoEv.", incident: true };
    case 24: return { ok: false, reason: "Your charged battery's door didn't open. You haven't been charged. Call DandoEv and we'll open it.", incident: true };
    case 29: return { ok: false, reason: "The cabinet didn't see you take the charged battery. You haven't been charged. Call DandoEv.", incident: true };
    default: return { ok: false, reason: "The cabinet stopped the swap. You haven't been charged. Call DandoEv if your battery is inside.", incident: true };
  }
}

/** Yunku's door status → ours (0 charging, 1 full, 2 empty, 3 fault). */
export function doorState(boxStatus: number | null): 0 | 1 | 2 | 3 {
  if (boxStatus === 0) return 2;
  if (boxStatus === 2) return 1;
  if (boxStatus === 1 || boxStatus === 7) return 0;
  return 3; // error, unrecognised battery, forbidden, or something new
}

/** "8:00-22:00" → ["08:00", "22:00"]; null when it isn't a plain pair of times. */
export function hoursFrom(raw: unknown): [string, string] | null {
  const m = /^\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*[-–~～至]\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*$/.exec(String(raw ?? ''));
  if (!m || Number(m[1]) > 24 || Number(m[3]) > 24 || Number(m[2]) > 59 || Number(m[4]) > 59) return null;
  const t = (h: string, min: string) => `${String(Number(h) % 24).padStart(2, '0')}:${min}`;
  return [t(m[1], m[2]), t(m[3], m[4])];
}

/** Yunku's clock (China, UTC+8), as its record search wants it. */
export const yunkuTime = (d: Date) => new Date(d.getTime() + 8 * 3600_000).toISOString().slice(0, 19).replace('T', ' ');
