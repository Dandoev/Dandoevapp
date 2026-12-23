// ============================================================
// Push notifications sent straight to Apple (APNs) and Google (FCM), without Expo's
// push service. The app registers the phone's own token (see ebike-mobile
// usePushNotifications) with platform "apns" or "fcm".
//
// Keys (Admin → Integrations, or environment variables):
//   APNS_KEY_ID, APNS_TEAM_ID, APNS_PRIVATE_KEY (.p8 text), APNS_BUNDLE_ID (default com.dandoev.mobile)
//   FCM_SERVICE_ACCOUNT_JSON (Firebase → Project settings → Service accounts → Generate new private key)
// ============================================================
import crypto from 'crypto';
import http2 from 'http2';
import { getSetting } from './integration-settings';

export type PushResult = { ok: true } | { ok: false; reason: string; /** token is dead: stop using it */ unregister: boolean };

export interface PushMessage {
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

const b64url = (b: Buffer | string) => Buffer.from(b).toString('base64url');

/** Accept a .p8 pasted with or without line breaks. */
export function normalizePem(raw: string, label = 'PRIVATE KEY'): string {
  const body = raw
    .replace(/\\n/g, '\n')
    .replace(/-----(BEGIN|END)[^-]*-----/g, '')
    .replace(/\s+/g, '');
  return `-----BEGIN ${label}-----\n${body.match(/.{1,64}/g)?.join('\n') ?? ''}\n-----END ${label}-----\n`;
}

// ---------------------------------------------------------------- APNs

let apnsJwt: { token: string; at: number; keyId: string } | null = null;

async function apnsConfig() {
  const [keyId, teamId, key, bundleId] = await Promise.all([
    getSetting('APNS_KEY_ID'),
    getSetting('APNS_TEAM_ID'),
    getSetting('APNS_PRIVATE_KEY'),
    getSetting('APNS_BUNDLE_ID'),
  ]);
  if (!keyId || !teamId || !key) return null;
  return { keyId: keyId.trim(), teamId: teamId.trim(), key: normalizePem(key), bundleId: (bundleId || 'com.dandoev.mobile').trim() };
}

/** Apple accepts the same signed token for up to an hour; refresh every 50 minutes. */
function apnsToken(cfg: { keyId: string; teamId: string; key: string }): string {
  if (apnsJwt && apnsJwt.keyId === cfg.keyId && Date.now() - apnsJwt.at < 50 * 60_000) return apnsJwt.token;
  const header = b64url(JSON.stringify({ alg: 'ES256', kid: cfg.keyId }));
  const claims = b64url(JSON.stringify({ iss: cfg.teamId, iat: Math.floor(Date.now() / 1000) }));
  const signature = crypto.sign('sha256', Buffer.from(`${header}.${claims}`), { key: cfg.key, dsaEncoding: 'ieee-p1363' });
  apnsJwt = { token: `${header}.${claims}.${b64url(signature)}`, at: Date.now(), keyId: cfg.keyId };
  return apnsJwt.token;
}

/** Apple's answer for one request: status and body. */
function apnsRequest(host: string, path: string, headers: Record<string, string>, body: string): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const client = http2.connect(`https://${host}`);
    client.on('error', reject);
    const req = client.request({ ':method': 'POST', ':path': path, ...headers });
    let status = 0;
    let data = '';
    req.setEncoding('utf8');
    req.setTimeout(15_000, () => { req.close(); client.close(); reject(new Error('APNs timeout')); });
    req.on('response', (h) => { status = Number(h[':status']); });
    req.on('data', (chunk) => { data += chunk; });
    req.on('end', () => { client.close(); resolve({ status, body: data }); });
    req.on('error', (e) => { client.close(); reject(e); });
    req.end(body);
  });
}

/**
 * Send to an iPhone. Tokens from TestFlight / App Store builds use Apple's production
 * server; a token stored as "apns-sandbox" (a development build) uses the sandbox.
 * [topic] is the receiving app's bundle ID: the DandoEv app by default (APNS_BUNDLE_ID),
 * or another app of the same Apple team, e.g. the Rider app. One .p8 key covers them all.
 */
export async function sendApns(token: string, msg: PushMessage, sandbox = false, topic?: string): Promise<PushResult> {
  const cfg = await apnsConfig();
  if (!cfg) return { ok: false, reason: 'APNs keys are not set (Admin → Integrations → Push notifications)', unregister: false };
  const payload = JSON.stringify({
    aps: { alert: { title: msg.title, body: msg.body }, sound: 'default' },
    ...(msg.data ?? {}),
  });
  const res = await apnsRequest(sandbox ? 'api.sandbox.push.apple.com' : 'api.push.apple.com', `/3/device/${token}`, {
    authorization: `bearer ${apnsToken(cfg)}`,
    'apns-topic': topic ?? cfg.bundleId,
    'apns-push-type': 'alert',
    'apns-priority': '10',
    'content-type': 'application/json',
  }, payload);
  if (res.status === 200) return { ok: true };
  let reason = `HTTP ${res.status}`;
  try { reason = JSON.parse(res.body).reason ?? reason; } catch { /* keep status */ }
  // 410 = app removed; BadDeviceToken = token from the other (sandbox/production) server or invalid.
  const unregister = res.status === 410 || reason === 'Unregistered' || reason === 'BadDeviceToken';
  return { ok: false, reason, unregister };
}

// ---------------------------------------------------------------- FCM (HTTP v1)

let fcmAccess: { token: string; expires: number; email: string } | null = null;

async function fcmAccount(): Promise<{ project_id: string; client_email: string; private_key: string } | null> {
  const raw = await getSetting('FCM_SERVICE_ACCOUNT_JSON');
  if (!raw) return null;
  try {
    // A key pasted into a dashboard is often wrapped onto several lines, which breaks the JSON
    // (line breaks inside its strings). JSON needs no line breaks at all, so drop them and retry.
    let a;
    try { a = JSON.parse(raw); } catch { a = JSON.parse(raw.replace(/[\r\n]+/g, '')); }
    if (!a.project_id || !a.client_email || !a.private_key) return null;
    return { project_id: a.project_id, client_email: a.client_email, private_key: normalizePem(a.private_key) };
  } catch {
    return null;
  }
}

async function fcmAccessToken(a: { client_email: string; private_key: string }): Promise<string> {
  if (fcmAccess && fcmAccess.email === a.client_email && Date.now() < fcmAccess.expires - 60_000) return fcmAccess.token;
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({
    iss: a.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const signature = crypto.sign('RSA-SHA256', Buffer.from(`${header}.${claims}`), a.private_key);
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${header}.${claims}.${b64url(signature)}` }),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!res.ok || !json.access_token) throw new Error(`Google sign-in failed: ${json.error_description ?? res.status}`);
  fcmAccess = { token: json.access_token, expires: Date.now() + (json.expires_in ?? 3600) * 1000, email: a.client_email };
  return fcmAccess.token;
}

/** Send to an Android phone. */
export async function sendFcm(token: string, msg: PushMessage): Promise<PushResult> {
  const account = await fcmAccount();
  if (!account) return { ok: false, reason: 'Firebase key is not set (Admin → Integrations → Push notifications)', unregister: false };
  const access = await fcmAccessToken(account);
  // FCM data values must be strings.
  const data = Object.fromEntries(Object.entries(msg.data ?? {}).map(([k, v]) => [k, typeof v === 'string' ? v : JSON.stringify(v)]));
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      message: {
        token,
        notification: { title: msg.title, body: msg.body },
        data,
        android: { priority: 'HIGH', notification: { channel_id: 'default', sound: 'default' } },
      },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (res.ok) return { ok: true };
  const json = (await res.json().catch(() => ({}))) as { error?: { status?: string; message?: string; details?: { errorCode?: string }[] } };
  const code = json.error?.details?.find((d) => d.errorCode)?.errorCode ?? json.error?.status ?? `HTTP ${res.status}`;
  const unregister = code === 'UNREGISTERED' || (res.status === 404 && code === 'NOT_FOUND') || code === 'INVALID_ARGUMENT' && /registration token/i.test(json.error?.message ?? '');
  return { ok: false, reason: `${code}: ${json.error?.message ?? ''}`.trim(), unregister };
}
