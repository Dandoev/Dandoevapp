import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ rows: [] as any[], bvn: [] as any[], audits: [] as any[], role: 'super_admin' }));
vi.mock('@/lib/prisma', () => {
  const identityLookup = {
    create: async ({ data }: any) => { const r = { resultEncrypted: null, message: null, summary: null, providerRef: null, createdAt: new Date(), ...data, id: `l${db.rows.length + 1}` }; db.rows.push(r); return r; },
    update: async ({ where, data }: any) => Object.assign(db.rows.find((r) => r.id === where.id), data),
    findUnique: async ({ where }: any) => db.rows.find((r) => r.id === where.id) ?? null,
    findMany: async () => [...db.rows],
    groupBy: async () => Object.entries(Object.groupBy(db.rows, (r) => r.type)).map(([type, l]) => ({ type, _count: { _all: l!.length } })),
  };
  return { default: {
    identityLookup, bvnVerification: { findMany: async () => db.bvn, count: async () => db.bvn.length },
    user: { findUnique: async () => ({ firstName: 'Super', lastName: 'Admin' }) }, auditLog: { create: async ({ data }: any) => { db.audits.push(data); } },
  } };
});
vi.mock('@/lib/integration-settings', () => ({ getSetting: async (k: string) => (k === 'MONO_LOOKUP_SECRET_KEY' ? 'test_key' : undefined) }));
vi.mock('@/lib/auth', () => ({ extractBearerToken: () => 't', verifySupabaseToken: async () => ({ sub: 'admin1', role: db.role }) }));
vi.mock('@/lib/user-profile', () => ({ ensureUserProfile: async () => {}, isDeletedProfile: () => false }));
vi.mock('@/lib/staff-access', () => ({ sectionBlock: async () => null }));
vi.mock('@/lib/rate-limiter', () => ({ checkRateLimit: async () => ({ allowed: true }), rateLimitResponse: () => null }));

import { NextRequest } from 'next/server';
import { cacWarning, cleanRecord, confirmBvnCode, getLookup, listLookups, lookupReport, lookupSchema, recordPhoto, runLookup, sendBvnCode, type LookupInput } from '@/lib/mono-lookups';
import { GET, POST } from '@/app/api/admin/lookups/route';
import { canSee, STAFF_ROLES } from '@/lib/admin-access';

const staff = { id: 'admin1', name: 'Super Admin' };
const calls: { url: string; body: any; headers: any }[] = [];
const mono = (...answers: { status?: number; body: any }[]) => vi.stubGlobal('fetch', async (url: string, init: any) => {
  calls.push({ url, body: init?.body ? JSON.parse(init.body) : undefined, headers: init?.headers });
  const a = answers.length > 1 ? answers.shift()! : answers[0];
  return new Response(typeof a.body === 'string' ? a.body : JSON.stringify(a.body), { status: a.status ?? 200 });
});
const ok = (data: unknown) => ({ body: { status: 'successful', data } });
const parse = (v: unknown) => lookupSchema.parse(v) as LookupInput;
const PHOTO = '/9j/' + 'A'.repeat(400);

beforeEach(() => { db.rows = []; db.bvn = []; db.audits = []; db.role = 'super_admin'; calls.length = 0; });

describe('what staff type in', () => {
  it('tidies good input', () => {
    expect(parse({ type: 'cac', kind: 'RC', number: 'rc 123-4567' })).toMatchObject({ number: '1234567' });
    expect(parse({ type: 'nin', number: '123 4567 8901' })).toMatchObject({ number: '12345678901' });
    expect(parse({ type: 'nin', number: 'ab12cd34ef56gh78' })).toMatchObject({ number: 'AB12CD34EF56GH78' });
    expect(parse({ type: 'watchlist', subject: 'company', name: 'Nomo Ltd', address: 'Lagos', country: 'ng' })).toMatchObject({ subject: 'company' });
  });
  it.each([
    { type: 'bvn', number: '123' }, { type: 'nin', number: '1234567890' }, { type: 'account', number: '0123456789' }, { type: 'cac', kind: 'XX', number: '1' },
    { type: 'passport', number: '12345678', lastName: 'Musa', dateOfBirth: '1990-01-01' }, { type: 'passport', number: 'A12345678', lastName: 'Musa', dateOfBirth: '2999-01-01' },
    { type: 'watchlist', subject: 'person', name: 'Amina', country: 'ng' }, { type: 'watchlist', subject: 'company', name: 'Nomo', country: 'ng' },
  ])('refuses %o before anything is charged', (v) => { expect(lookupSchema.safeParse(v).success).toBe(false); });
});

describe('each lookup asks Mono the documented way', () => {
  it.each([
    [{ type: 'cac', kind: 'RC', number: '123' }, '/cac/profile/123', undefined],
    [{ type: 'account', number: '0123456789', bankCode: '000015' }, '/account-number', { nip_code: '000015', account_number: '0123456789' }],
    [{ type: 'nin', number: '12345678901' }, '/nin', { nin: '12345678901' }],
    [{ type: 'drivers_licence', number: 'AAD232082', firstName: 'Sam', lastName: 'Ola', dateOfBirth: '1990-01-01' }, '/driver_license', { license_number: 'AAD232082', date_of_birth: '1990-01-01', first_name: 'Sam', last_name: 'Ola' }],
    [{ type: 'passport', number: 'A12345678', lastName: 'Ola', dateOfBirth: '1990-01-01' }, '/passport', { passport_number: 'A12345678', last_name: 'Ola', date_of_birth: '1990-01-01' }],
    [{ type: 'tin', number: 'RC1234567', channel: 'CAC' }, '/tin', { number: 'RC1234567', channel: 'CAC' }],
    [{ type: 'watchlist', subject: 'person', name: 'Amina K', dateOfBirth: '1941-08-17', gender: 'female', country: 'ng', bvn: '' }, '/watchlist', { type: 'individual', name: 'Amina K', date_of_birth: '1941-08-17', gender: 'female', country: 'ng' }],
    [{ type: 'watchlist', subject: 'company', name: 'Nomo', address: 'Lagos', country: 'ng' }, '/watchlist', { type: 'entity', name: 'Nomo', address: 'Lagos', country: 'ng' }],
  ])('%o', async (input, path, body) => {
    mono(ok({ id: 'x1' }));
    await runLookup(parse(input), staff);
    expect(calls[0].url).toBe(`https://api.withmono.com/v3/lookup${path}`);
    expect(calls[0].body).toEqual(body);
    expect(calls[0].headers['mono-sec-key']).toBe('test_key');
  });
});

describe('saving', () => {
  it('shows the photo once; stores the rest encrypted, without photo or religion', async () => {
    mono(ok({ firstname: 'JOSHUA', surname: 'MUSA', birthdate: '01-01-1990', nin: '12345678901', religion: 'x', nok_surname: 'AGBA', photo: PHOTO, signature: PHOTO }));
    const r = await runLookup(parse({ type: 'nin', number: '12345678901' }), staff);
    expect(r.photo).toMatch(/^data:image\/jpeg/);
    const row = db.rows[0];
    expect(row).toMatchObject({ status: 'successful', name: 'JOSHUA MUSA', numberLast4: '8901' });
    expect(JSON.stringify(row)).not.toContain('12345678901');
    const d = (await getLookup(r.id))!;
    expect(d.result).toEqual({ firstname: 'JOSHUA', surname: 'MUSA', birthdate: '01-01-1990', nin: '12345678901' });
    expect(d.number).toBe('•••• 8901');
  });
  it('a refusal, a missing record and silence are kept, not lost', async () => {
    mono({ status: 400, body: { status: 'failed', message: 'Invalid account' } });
    await runLookup(parse({ type: 'account', number: '0123456789', bankCode: '000015' }), staff);
    mono({ status: 404, body: { status: 'failed', message: 'No match' } });
    await runLookup(parse({ type: 'cac', kind: 'RC', number: '1' }), staff);
    vi.stubGlobal('fetch', async () => { throw new Error('timeout'); });
    await runLookup(parse({ type: 'cac', kind: 'RC', number: '1' }), staff);
    expect(db.rows.map((r) => r.status)).toEqual(['failed', 'not_found', 'failed']);
    expect(db.rows[2].message).toMatch(/may still have been charged/);
  });
  it('only real pictures get through', () => {
    expect(recordPhoto({ photo: '<svg onload=x>'.repeat(40) })).toBeNull();
    expect(cleanRecord({ a: null, b: '', c: { photo: 'x' }, d: false, e: [] })).toEqual({ d: false, e: [] });
  });
  it('warns when CAC returned another kind of business', () => {
    expect(cacWarning('RC', { classification: 'BUSINESS_NAME', rc_number: '33' })).toMatch(/BN record/);
    expect(cacWarning('BN', { classification: 'BUSINESS_NAME' })).toBeNull();
    expect(cacWarning('RC', { classification: null })).toBeNull();
  });
});

describe('BVN needs its owner’s code', () => {
  it('sends, survives a wrong code, then shows the identity', async () => {
    mono(ok({ session_id: 'sess', methods: [{ method: 'phone', hint: '080****1234' }] }), { body: { status: 'successful', data: null } }, { status: 400, body: { status: 'failed', message: 'Invalid code' } }, ok({ first_name: 'Ada', last_name: 'Obi', dob: '1990-02-03' }));
    const r = await runLookup(parse({ type: 'bvn', number: '22123456789' }), staff);
    expect(r.methods).toHaveLength(1);
    expect(JSON.stringify(db.rows[0])).not.toContain('"sess"');
    await sendBvnCode(r.id, 'phone');
    expect(calls[1].headers['x-session-id']).toBe('sess');
    await expect(confirmBvnCode(r.id, '0000')).rejects.toThrow('Invalid code');
    expect(db.rows[0].status).toBe('awaiting_code');
    await confirmBvnCode(r.id, '1234');
    expect(db.rows[0]).toMatchObject({ status: 'successful', name: 'Ada Obi', providerRef: null });
    await expect(confirmBvnCode(r.id, '1234')).rejects.toThrow('already finished');
  });
  it('stops after 10 minutes', async () => {
    mono(ok({ session_id: 's', methods: [] }));
    const r = await runLookup(parse({ type: 'bvn', number: '22123456789' }), staff);
    db.rows[0].createdAt = new Date(Date.now() - 11 * 60_000);
    await expect(confirmBvnCode(r.id, '1234')).rejects.toThrow('run out');
    expect((await listLookups({})).rows[0].status).toBe('expired');
  });
});

describe('watchlist and reports', () => {
  it('fills in when Mono finishes, then offers the PDF', async () => {
    mono(ok({ id: 'aml_1', status: 'processing' }), ok({ id: 'aml_1', status: 'processing' }), ok({ id: 'aml_1', status: 'completed', match_found: true, risk_level: 'medium' }), { body: '%PDF-1.7 x' });
    const r = await runLookup(parse({ type: 'watchlist', subject: 'company', name: 'Nomo', address: 'Lagos', country: 'ng' }), staff);
    expect((await getLookup(r.id))!.status).toBe('processing');
    expect(await getLookup(r.id)).toMatchObject({ status: 'successful', name: 'Nomo', summary: 'Match found · medium risk', report: 'Screening report' });
    await lookupReport(r.id);
    expect(calls[3].url).toMatch(/watchlist\/aml_1\/report$/);
  });
  it('never passes off something else as a PDF', async () => {
    mono(ok({ id: 77, approved_name: 'NOMO' }), { body: '<html>' });
    const r = await runLookup(parse({ type: 'cac', kind: 'RC', number: '1' }), staff);
    await expect(lookupReport(r.id)).rejects.toThrow('could not make the report');
  });
});

describe('access and the list', () => {
  const req = (body?: object) => new NextRequest('http://x/api/admin/lookups', body ? { method: 'POST', body: JSON.stringify(body) } : {});
  it('is for the super admin only', async () => {
    expect(STAFF_ROLES.filter((r) => canSee(r, 'lookup'))).toEqual(['super_admin']);
    mono(ok({}));
    for (const role of ['finance_admin', 'compliance_officer', 'operations_admin', 'customer']) {
      db.role = role;
      expect((await GET(req())).status).toBe(403);
      expect((await POST(req({ type: 'nin', number: '12345678901' }))).status).toBe(403);
    }
    expect(calls).toHaveLength(0);
  });
  it('audits without the full number', async () => {
    mono(ok({ firstname: 'A', surname: 'B' }));
    expect((await POST(req({ type: 'nin', number: '12345678901', reason: 'New dealer' }))).status).toBe(200);
    expect(db.audits[0]).toMatchObject({ action: 'identity_lookup', details: 'NIN lookup with Mono, number ending 8901. Reason: New dealer' });
  });
  it('adds customers’ own BVN checks', async () => {
    db.bvn = [{ id: 'b1', status: 'verified', bvnLast4: '4321', bvnFullName: 'ADA OBI', bvnDob: null, createdAt: new Date(), user: { firstName: 'Ada', lastName: 'Obi' } }];
    const l = await listLookups({});
    expect(l).toMatchObject({ total: 1, counts: { bvn: 1 } });
    expect(l.rows[0]).toMatchObject({ source: 'customer', status: 'successful', number: '•••• 4321' });
  });
});
