#!/usr/bin/env node
// ============================================================
// HTTP smoke tests against a running DandoEv server.
//   BASE_URL=http://localhost:3100 node tests/http/smoke.mjs
// Optional, to test that correctly signed webhooks are accepted:
//   PAYSTACK_SECRET_KEY, SMILE_ID_PARTNER_ID, SMILE_ID_API_KEY,
//   BYTID_WEBHOOK_SECRET, MONO_WEBHOOK_SECRET (the same values the server uses).
// Checks only behaviour that needs no login: pages, redirects, security
// headers, that private APIs refuse anonymous callers, and webhook signatures.
// ============================================================
import crypto from 'node:crypto';

const BASE = (process.env.BASE_URL || 'http://localhost:3100').replace(/\/+$/, '');
const results = [];

async function check(name, fn) {
  try {
    const detail = await fn();
    results.push({ ok: true, name, detail: detail || '' });
  } catch (e) {
    results.push({ ok: false, name, detail: e.message });
  }
}

// 20-second limit per request: a request that hangs is a failure, not a wait.
const req = (path, init = {}) => fetch(BASE + path, { redirect: 'manual', signal: AbortSignal.timeout(20_000), ...init });
function expectStatus(res, ...allowed) {
  if (!allowed.includes(res.status)) throw new Error(`got HTTP ${res.status}, expected ${allowed.join(' or ')}`);
  return `HTTP ${res.status}`;
}
const json = (body) => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

// ---- Public pages ----
for (const path of ['/', '/bikes', '/terms', '/auth/signin', '/auth/signup']) {
  await check(`page ${path} loads`, async () => expectStatus(await req(path), 200));
}

// ---- Private pages send signed-out visitors to sign in ----
for (const path of ['/dashboard', '/admin', '/bnpl/rider', '/bnpl/kyc', '/receipts', '/checkout']) {
  await check(`page ${path} redirects to sign-in when signed out`, async () => {
    const res = await req(path);
    expectStatus(res, 307, 308);
    const loc = res.headers.get('location') || '';
    if (!loc.includes('/auth/signin')) throw new Error(`redirected to ${loc}`);
    return `→ ${loc.replace(BASE, '')}`;
  });
}

// ---- Security headers ----
await check('security headers are set', async () => {
  const h = (await req('/')).headers;
  const need = {
    'x-frame-options': (v) => v === 'DENY',
    'x-content-type-options': (v) => v === 'nosniff',
    'strict-transport-security': (v) => v.includes('max-age='),
    'content-security-policy': (v) => v.includes("default-src 'self'"),
    'permissions-policy': (v) => v.includes('microphone=()'),
    'x-request-id': (v) => v.length > 0,
  };
  const bad = Object.entries(need).filter(([k, ok]) => !ok(h.get(k) || '')).map(([k]) => k);
  if (bad.length) throw new Error(`missing or wrong: ${bad.join(', ')}`);
});
await check('security policy allows Google Maps and Smile ID only where needed', async () => {
  const h = (await req('/')).headers;
  const csp = h.get('content-security-policy') || '';
  const pp = h.get('permissions-policy') || '';
  for (const s of ['https://maps.googleapis.com', 'https://cdn.usesmileid.com']) if (!csp.includes(s)) throw new Error(`CSP missing ${s}`);
  if (!pp.includes('camera=(self')) throw new Error('camera not allowed for the selfie check');
});

// ---- Private APIs refuse anonymous callers ----
const privateApis = [
  ['GET', '/api/kyc/status'], ['GET', '/api/kyc/bvn'], ['GET', '/api/receipts'], ['GET', '/api/rider-platforms'], ['GET', '/api/user/work-details'], ['PATCH', '/api/user/work-details'],
  ['GET', '/api/rider-verification'], ['GET', '/api/user/account/deletion-request'], ['GET', '/api/wallet/savings'],
  ['GET', '/api/loans'], ['GET', '/api/orders'], ['POST', '/api/kyc/bvn/start'], ['POST', '/api/kyc/smile/session'],
  ['POST', '/api/kyc/address'], ['POST', '/api/kyc/documents/upload'], ['POST', '/api/payments/initialize'],
  ['POST', '/api/wallet/withdraw'], ['GET', '/api/receipts/00000000-0000-0000-0000-000000000000'],
];
const adminApis = [
  ['GET', '/api/admin/stats'], ['GET', '/api/admin/integrations'], ['PUT', '/api/admin/integrations'],
  ['GET', '/api/admin/fleet-map'], ['GET', '/api/admin/receipts'], ['POST', '/api/admin/receipts'],
  ['GET', '/api/admin/rider-verifications'], ['GET', '/api/admin/deletion-requests'], ['GET', '/api/admin/bike-units'],
  ['GET', '/api/admin/sign-in-events'], ['GET', '/api/admin/maps-config'], ['GET', '/api/admin/users'],
];
for (const [method, path] of [...privateApis, ...adminApis]) {
  await check(`${method} ${path} refuses anonymous callers`, async () => expectStatus(await req(path, { method }), 401));
}
await check('a fake login token is refused', async () =>
  expectStatus(await req('/api/kyc/status', { headers: { Authorization: 'Bearer not-a-real-token' } }), 401));

// ---- Sign-up / sign-in input checks (before any account is touched) ----
await check('sign-up rejects a weak password', async () => {
  const res = await req('/api/auth/signup', json({ firstName: 'Test', lastName: 'User', email: 'test@example.com', password: 'weak' }));
  return expectStatus(res, 400, 429);
});
await check('sign-in rejects an invalid email', async () => expectStatus(await req('/api/auth/signin', json({ email: 'nope', password: 'x' })), 400, 429));
await check('sign-up rejects malformed JSON', async () =>
  expectStatus(await req('/api/auth/signup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' }), 400, 429));

// ---- Webhooks reject forged requests ----
const body = JSON.stringify({ event: 'charge.success', data: { reference: `smoke-${Date.now()}` } });
const hmac = (alg, key, data, enc = 'hex') => crypto.createHmac(alg, key).update(data).digest(enc);

await check('Paystack webhook: missing signature refused', async () => expectStatus(await req('/api/webhooks/paystack', { method: 'POST', body }), 401));
await check('Paystack webhook: forged signature refused', async () =>
  expectStatus(await req('/api/webhooks/paystack', { method: 'POST', body, headers: { 'x-paystack-signature': hmac('sha512', 'attacker', body) } }), 401));
if (process.env.PAYSTACK_SECRET_KEY) {
  await check('Paystack webhook: correctly signed request accepted', async () => {
    const res = await req('/api/webhooks/paystack', { method: 'POST', body, headers: { 'x-paystack-signature': hmac('sha512', process.env.PAYSTACK_SECRET_KEY, body) } });
    if (res.status === 401) throw new Error('valid signature was refused');
    return `HTTP ${res.status} (not refused)`;
  });
}

const smileBody = JSON.stringify({ status: 'clear', product: 'biometric_kyc', partner_params: { job_id: crypto.randomUUID() } });
await check('Smile ID webhook: unsigned request refused', async () => expectStatus(await req('/api/webhooks/smileid', { method: 'POST', body: smileBody }), 401));
await check('Smile ID webhook: forged signature refused', async () => {
  const ts = new Date().toISOString();
  return expectStatus(await req('/api/webhooks/smileid', { method: 'POST', body: smileBody, headers: { 'Response-Timestamp': ts, 'Response-Signature': hmac('sha256', 'attacker', ts + '1' + 'sid_request', 'base64') } }), 401);
});
if (process.env.SMILE_ID_API_KEY && process.env.SMILE_ID_PARTNER_ID) {
  await check('Smile ID webhook: correctly signed request accepted', async () => {
    const ts = new Date().toISOString();
    const sig = hmac('sha256', process.env.SMILE_ID_API_KEY, ts + process.env.SMILE_ID_PARTNER_ID + 'sid_request', 'base64');
    const res = await req('/api/webhooks/smileid', { method: 'POST', body: smileBody, headers: { 'Response-Timestamp': ts, 'Response-Signature': sig } });
    if (res.status === 401) throw new Error('valid signature was refused');
    return `HTTP ${res.status} (not refused)`;
  });
}

const bytidBody = JSON.stringify({ id: `evt_${crypto.randomUUID()}`, type: 'address.completed', data: { id: crypto.randomUUID() } });
const bytidSig = (secret) => { const t = Math.floor(Date.now() / 1000); return `t=${t},v1=${hmac('sha256', secret, `${t}.${bytidBody}`)}`; };
await check('Bytid webhook: forged signature refused', async () =>
  expectStatus(await req('/api/webhooks/bytid', { method: 'POST', body: bytidBody, headers: { 'Bytid-Signature': bytidSig('attacker') } }), 401));
if (process.env.BYTID_WEBHOOK_SECRET) {
  await check('Bytid webhook: correctly signed request accepted', async () => {
    const res = await req('/api/webhooks/bytid', { method: 'POST', body: bytidBody, headers: { 'Bytid-Signature': bytidSig(process.env.BYTID_WEBHOOK_SECRET) } });
    if (res.status === 401) throw new Error('valid signature was refused');
    return `HTTP ${res.status} (not refused)`;
  });
}

const monoBody = JSON.stringify({ event: 'mono.events.account_updated', data: { id: `smoke-${Date.now()}` } });
await check('Mono webhook: forged signature refused', async () =>
  expectStatus(await req('/api/webhooks/mono', { method: 'POST', body: monoBody, headers: { 'mono-webhook-secret': hmac('sha512', 'attacker', monoBody) } }), 401));
await check('Mono webhook: request signed with an empty key refused', async () =>
  expectStatus(await req('/api/webhooks/mono', { method: 'POST', body: monoBody, headers: { 'mono-webhook-secret': hmac('sha512', '', monoBody) } }), 401));

// The old placeholder KYC webhook accepted any signature header; it is now retired.
await check('Retired placeholder KYC webhook cannot mark anyone verified', async () => {
  const res = await req('/api/webhooks/kyc', { ...json({ event_id: `smoke-${Date.now()}`, user_id: '00000000-0000-0000-0000-000000000000', result: 'passed' }), headers: { 'Content-Type': 'application/json', 'x-kyc-signature': 'anything' } });
  if (res.status === 401 || res.status === 410) return `refused (HTTP ${res.status})`;
  throw new Error(`accepted with a fake signature (HTTP ${res.status}) — anyone could mark a user as KYC-verified`);
});
await check('Retired mock KYC session endpoint is gone', async () => expectStatus(await req('/api/kyc/initiate', { method: 'POST' }), 401, 410));

// ---- Misc ----
await check('unknown page returns 404', async () => expectStatus(await req('/this-page-does-not-exist'), 404));

// ---- Report ----
const failed = results.filter((r) => !r.ok);
for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? `  (${r.detail})` : ''}`);
console.log(`\n${results.length - failed.length} passed, ${failed.length} failed`);
process.exitCode = failed.length ? 1 : 0;
