// ============================================================
// Admin → Lookup (super admin): CAC, BVN, account, NIN, driver's licence, passport, TIN
// and watchlist checks with Mono Lookup v3. Docs: https://docs.mono.co/docs/lookup/overview
//
// Mono has no API that lists past lookups, so each one run here is kept in identity_lookups.
// Numbers and results are encrypted; the list only ever shows the last 4 characters.
// Photos and signatures are shown once, when the lookup is run, and never stored.
// Mono charges for lookups, so the row is saved BEFORE Mono is called: no billed check is lost.
// ============================================================
import crypto from 'crypto';
import { z } from 'zod';
import prisma from './prisma';
import logger from './logger';
import { decryptField, encryptField } from './field-encryption';
import {
  MonoLookupError, fetchBvnLookupDetails, getMonoSecretKey, initiateBvnLookup, lookupDriversLicence, lookupNin,
  monoV1V3Fetch, sendBvnLookupOtp, type BvnLookupMethod, type BvnOtpMethod,
} from './mono';
import { CAC_KINDS, type LookupDetail, type LookupRow, type LookupStatus, type LookupType } from './lookup-types';

const V3 = 'https://api.withmono.com/v3/lookup';
/** Mono's BVN session lasts 10 minutes. */
export const BVN_SESSION_MS = 10 * 60_000;

// ---- What staff type in ----
const compact = (s: string) => s.replace(/[\s-]/g, '').toUpperCase();
const numberLike = (re: RegExp, message: string) => z.string().max(60).transform(compact).pipe(z.string().regex(re, message));
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the date of birth')
  .refine((d) => !Number.isNaN(Date.parse(d)) && Date.parse(d) < Date.now(), 'Enter a real date of birth');
const name = z.string().trim().min(2, 'Enter the name').max(120);
const country = z.string().regex(/^[a-z]{2}$/, 'Choose the country');
const reason = z.string().trim().max(300).optional();

export const lookupSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('cac'), reason, kind: z.enum(CAC_KINDS),
    // "RC 123456" → 123456: Mono takes the digits.
    number: z.string().max(60).transform((s) => compact(s).replace(/^(RC|BN|IT|LLP|LP)/, '')).pipe(z.string().regex(/^\d{1,10}$/, 'Enter the registration number (digits only)')),
  }),
  z.object({ type: z.literal('bvn'), reason, number: numberLike(/^\d{11}$/, 'A BVN has 11 digits') }),
  z.object({
    type: z.literal('account'), reason, number: numberLike(/^\d{10}$/, 'An account number has 10 digits'),
    bankCode: z.string().regex(/^\d{3,9}$/, 'Choose the bank'), bankName: z.string().trim().max(120).optional(),
  }),
  z.object({ type: z.literal('nin'), reason, number: numberLike(/^(\d{11}|[A-Z0-9]{16})$/, 'A NIN has 11 digits; a virtual NIN has 16 letters and numbers') }),
  z.object({ type: z.literal('drivers_licence'), reason, number: numberLike(/^[A-Z0-9]{5,30}$/, 'Enter the licence number'), firstName: name, lastName: name, dateOfBirth: date }),
  z.object({ type: z.literal('passport'), reason, number: numberLike(/^[A-Z]\d{8}$/, 'A passport number has one letter and 8 digits'), lastName: name, dateOfBirth: date }),
  z.object({ type: z.literal('tin'), reason, channel: z.enum(['TIN', 'CAC']), number: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{5,20}$/, 'Enter the number') }),
  z.discriminatedUnion('subject', [
    z.object({
      type: z.literal('watchlist'), subject: z.literal('person'), reason, name, dateOfBirth: date, gender: z.enum(['male', 'female'], 'Choose the gender'), country,
      bvn: numberLike(/^(\d{11})?$/, 'A BVN has 11 digits').optional(),
    }),
    z.object({ type: z.literal('watchlist'), subject: z.literal('company'), reason, name, country, address: z.string().trim().min(3, 'Enter the address').max(300) }),
  ]),
]);
export type LookupInput = z.infer<typeof lookupSchema>;

// ---- Small helpers ----
/** One-way keyed fingerprint, so a full number can be searched for while it's stored encrypted. */
export function numberHash(value: string): string {
  return crypto.createHmac('sha256', `lookup-number:${process.env.FIELD_ENCRYPTION_KEY?.trim()}`).update(compact(value)).digest('hex');
}
const mask = (last4: string | null) => (last4 ? `•••• ${last4}` : null);
const text = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '');
const join = (...v: unknown[]) => v.map(text).filter(Boolean).join(' ') || null;

/** Not kept or shown: pictures, and things about a person we have no use for. */
const DROP = /^(photo|photoid|image|signature|religion|pdf|userid|central_id|report_url|nok_.*|p(first|middle|sur)name)$/i;
/** The record without pictures, private extras and empty fields. */
export function cleanRecord(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(cleanRecord).filter((x) => x !== undefined);
  if (v && typeof v === 'object') {
    const entries = Object.entries(v).filter(([k]) => !DROP.test(k)).map(([k, x]) => [k, cleanRecord(x)] as const).filter(([, x]) => x !== undefined);
    return entries.length ? Object.fromEntries(entries) : undefined;
  }
  return v === null || v === undefined || v === '' ? undefined : v;
}

/** The face on the record, for showing once. Only real JPEG/PNG data gets through. */
export function recordPhoto(r: Record<string, unknown> | null): string | null {
  const raw = text(r?.photo ?? r?.photoId ?? r?.image).replace(/^data:image\/\w+;base64,/, '').replace(/\s/g, '');
  if (raw.length < 200 || !/^[A-Za-z0-9+/]+=*$/.test(raw)) return null;
  if (raw.startsWith('/9j/')) return `data:image/jpeg;base64,${raw}`;
  return raw.startsWith('iVBOR') ? `data:image/png;base64,${raw}` : null;
}

/** The name and one-line details for the list. */
export function describeRecord(type: LookupType, r: Record<string, unknown>): { name: string | null; summary: string | null } {
  switch (type) {
    case 'cac': return { name: join(r.approved_name), summary: join(text(r.classification).replace(/_/g, ' ').toLowerCase(), r.active === true ? '· active' : r.active === false ? '· not active' : '') };
    case 'account': return { name: join(r.name), summary: join((r.bank as { name?: string } | undefined)?.name) };
    case 'tin': return { name: join(r.taxpayer_name), summary: join(r.tax_office) };
    case 'watchlist': return { name: null, summary: r.match_found ? `Match found · ${text(r.risk_level) || 'unknown'} risk` : 'No match' };
    default: {
      const dob = text(r.dob ?? r.birthdate ?? r.birth_date ?? r.date_of_birth);
      return { name: text(r.full_name) || join(r.first_name ?? r.firstname, r.middle_name ?? r.middlename, r.last_name ?? r.surname), summary: dob ? `Born ${dob.slice(0, 10)}` : null };
    }
  }
}

const CAC_CLASS: Record<string, string> = { BUSINESS_NAME: 'BN', COMPANY: 'RC', INCORPORATED_TRUSTEE: 'IT', INCORPORATED_TRUSTEES: 'IT', LIMITED_LIABILITY_PARTNERSHIP: 'LLP', LIMITED_PARTNERSHIP: 'LP' };
/**
 * Mono takes only the digits, and CAC gives the same digits to different kinds (RC 123 and
 * BN 123 are two businesses). Say so when the record is another kind than staff chose.
 */
export function cacWarning(kind: string | undefined, r: Record<string, unknown> | null): string | null {
  const found = CAC_CLASS[text(r?.classification).toUpperCase().replace(/\s+/g, '_')];
  return kind && found && found !== kind ? `You asked for ${kind} ${text(r?.rc_number)}, but Mono returned a ${found} record with the same number. This may be a different business.` : null;
}

/** Mono may have done (and billed) the check even when its answer didn't reach us. */
const NO_ANSWER = "Mono didn't answer in time. The lookup may still have been charged.";
function failure(e: unknown): { status: LookupStatus; message: string } {
  if (e instanceof MonoLookupError) return { status: e.status === 404 ? 'not_found' : 'failed', message: e.message.slice(0, 300) };
  logger.error({ error: (e as Error).message }, 'Mono lookup failed');
  return { status: 'failed', message: NO_ANSWER };
}

// ---- Running a lookup ----
type Raw = Record<string, unknown> | null;

async function callMono(i: Exclude<LookupInput, { type: 'bvn' | 'watchlist' }>): Promise<Raw> {
  const post = (path: string, body: object) => monoV1V3Fetch<Record<string, unknown>>('lookup', `${V3}/${path}`, { method: 'POST', body: JSON.stringify(body) });
  switch (i.type) {
    case 'cac': return monoV1V3Fetch('lookup', `${V3}/cac/profile/${i.number}`);
    case 'nin': return (await lookupNin(i.number)) as Raw;
    case 'account': return post('account-number', { nip_code: i.bankCode, account_number: i.number });
    case 'drivers_licence': return lookupDriversLicence({ licenseNumber: i.number, dateOfBirth: i.dateOfBirth, firstName: i.firstName, lastName: i.lastName });
    case 'passport': return post('passport', { passport_number: i.number, last_name: i.lastName, date_of_birth: i.dateOfBirth });
    case 'tin': return post('tin', { number: i.number, channel: i.channel });
  }
}

const finished = (type: LookupType, raw: Record<string, unknown>) => {
  const d = describeRecord(type, raw);
  return {
    status: 'successful', message: null, completedAt: new Date(), resultEncrypted: encryptField(JSON.stringify(cleanRecord(raw) ?? {})), summary: d.summary,
    ...(d.name ? { name: d.name.slice(0, 200) } : {}),
  };
};

export interface RunResult { id: string; photo: string | null; methods?: BvnLookupMethod[] }

/** Saves the lookup, asks Mono, saves the answer. A refusal by Mono is a saved result, not an error. */
export async function runLookup(input: LookupInput, staff: { id: string; name: string }): Promise<RunResult> {
  const { reason: why, ...fields } = input;
  const number = 'number' in input ? input.number : 'bvn' in input ? input.bvn : undefined;
  const typedName = input.type === 'watchlist' ? input.name : input.type === 'drivers_licence' ? `${input.firstName} ${input.lastName}` : input.type === 'passport' ? input.lastName : null;
  const row = await prisma.identityLookup.create({
    data: {
      type: input.type, status: 'processing', name: typedName,
      numberLast4: number ? number.slice(-4) : null, numberHash: number ? numberHash(number) : null,
      inputEncrypted: encryptField(JSON.stringify(fields)), reason: why || null, createdBy: staff.id, createdByName: staff.name,
    },
    select: { id: true },
  });
  const save = (data: Record<string, unknown>) => prisma.identityLookup.update({ where: { id: row.id }, data });

  try {
    if (input.type === 'bvn') {
      const { session_id, methods } = await initiateBvnLookup(input.number);
      await save({ status: 'awaiting_code', providerRef: encryptField(session_id) });
      return { id: row.id, photo: null, methods };
    }
    if (input.type === 'watchlist') {
      const r = await monoV1V3Fetch<{ id: string }>('lookup', `${V3}/watchlist`, {
        method: 'POST',
        body: JSON.stringify(input.subject === 'person'
          ? { type: 'individual', name: input.name, date_of_birth: input.dateOfBirth, gender: input.gender, country: input.country, ...(input.bvn ? { bvn: input.bvn } : {}) }
          : { type: 'entity', name: input.name, address: input.address, country: input.country }),
      });
      await save({ providerRef: encryptField(r.id) });
      return { id: row.id, photo: null };
    }
    const raw = await callMono(input);
    await save(raw ? finished(input.type, raw) : { status: 'not_found', message: 'No record with these details.', completedAt: new Date() });
    return { id: row.id, photo: recordPhoto(raw) };
  } catch (e) {
    await save({ ...failure(e), completedAt: new Date() });
    return { id: row.id, photo: null };
  }
}

export class LookupStepError extends Error {
  constructor(message: string, public readonly status = 400) { super(message); }
}

async function openBvnSession(id: string) {
  const row = await prisma.identityLookup.findUnique({ where: { id } });
  if (!row || row.type !== 'bvn') throw new LookupStepError('Lookup not found.', 404);
  if (row.status !== 'awaiting_code' || !row.providerRef) throw new LookupStepError('This BVN lookup is already finished.', 409);
  if (Date.now() - row.createdAt.getTime() > BVN_SESSION_MS) throw new LookupStepError('The 10 minutes for this BVN lookup have run out. Start a new one.', 410);
  return decryptField(row.providerRef);
}

/** BVN step 2: Mono sends a code to the BVN owner's own phone or email. */
export async function sendBvnCode(id: string, method: BvnOtpMethod, phone?: string): Promise<void> {
  const session = await openBvnSession(id);
  await sendBvnLookupOtp(session, method, phone);
}

/** BVN step 3: the code the owner read out. A wrong code leaves the lookup open to try again. */
export async function confirmBvnCode(id: string, code: string): Promise<RunResult> {
  const raw = (await fetchBvnLookupDetails(await openBvnSession(id), code)) as Record<string, unknown>;
  await prisma.identityLookup.update({ where: { id }, data: { ...finished('bvn', raw), providerRef: null } });
  return { id, photo: recordPhoto(raw) };
}

/** Watchlist answers come later: ask Mono whether it's done. */
async function refreshWatchlist(row: { id: string; providerRef: string | null }): Promise<void> {
  if (!row.providerRef) return;
  const r = await monoV1V3Fetch<Record<string, unknown>>('lookup', `${V3}/watchlist/${encodeURIComponent(decryptField(row.providerRef))}`);
  if (r.status === 'completed') await prisma.identityLookup.update({ where: { id: row.id }, data: finished('watchlist', r) });
  else if (r.status === 'failed') await prisma.identityLookup.update({ where: { id: row.id }, data: { status: 'failed', message: text(r.message) || 'Mono could not finish the screening.', completedAt: new Date() } });
}

// ---- Reading ----
type DbRow = NonNullable<Awaited<ReturnType<typeof prisma.identityLookup.findUnique>>>;
const statusNow = (r: { status: string; createdAt: Date }): LookupStatus =>
  (r.status === 'awaiting_code' && Date.now() - r.createdAt.getTime() > BVN_SESSION_MS ? 'expired' : r.status) as LookupStatus;

const toRow = (r: Pick<DbRow, 'id' | 'type' | 'status' | 'name' | 'numberLast4' | 'summary' | 'createdByName' | 'createdAt'>): LookupRow => ({
  id: r.id, source: 'staff', type: r.type as LookupType, status: statusNow(r), name: r.name, number: mask(r.numberLast4), summary: r.summary, by: r.createdByName, createdAt: r.createdAt.toISOString(),
});

export async function getLookup(id: string): Promise<LookupDetail | null> {
  let row = await prisma.identityLookup.findUnique({ where: { id } });
  if (!row) return null;
  if (row.type === 'watchlist' && row.status === 'processing') {
    try {
      await refreshWatchlist(row);
      row = (await prisma.identityLookup.findUnique({ where: { id } })) ?? row;
    } catch (e) { logger.warn({ error: (e as Error).message, id }, 'Watchlist result not ready'); }
  }
  const input = JSON.parse(decryptField(row.inputEncrypted)) as Record<string, string>;
  const result = row.resultEncrypted ? (JSON.parse(decryptField(row.resultEncrypted)) as Record<string, unknown>) : null;
  const done = row.status === 'successful';
  return {
    ...toRow(row), input, result, message: row.message, reason: row.reason,
    warning: row.type === 'cac' ? cacWarning(input.kind, result) : null,
    report: done && row.type === 'watchlist' ? 'Screening report' : done && row.type === 'cac' && result?.id ? 'Status report' : null,
  };
}

/** The PDF Mono makes: a CAC status report or a watchlist screening report. */
export async function lookupReport(id: string): Promise<{ file: ArrayBuffer; fileName: string }> {
  const row = await prisma.identityLookup.findUnique({ where: { id } });
  const result = row?.resultEncrypted ? (JSON.parse(decryptField(row.resultEncrypted)) as { id?: string | number }) : null;
  const path = row?.type === 'cac' && result?.id ? `cac/company/${encodeURIComponent(String(result.id))}/status-report`
    : row?.type === 'watchlist' && row.status === 'successful' && row.providerRef ? `watchlist/${encodeURIComponent(decryptField(row.providerRef))}/report` : null;
  if (!path) throw new LookupStepError('There is no report for this lookup.', 404);
  const res = await fetch(`${V3}/${path}`, { headers: { 'mono-sec-key': await getMonoSecretKey('lookup') }, signal: AbortSignal.timeout(45_000) });
  const file = await res.arrayBuffer();
  if (!res.ok || Buffer.from(file.slice(0, 5)).toString('latin1') !== '%PDF-') throw new LookupStepError('Mono could not make the report right now. Try again in a minute.', 502);
  return { file, fileName: `${row!.type}-report-${id.slice(0, 8)}.pdf` };
}

export interface ListFilter { type?: LookupType; days?: number; source?: 'staff' | 'customer'; q?: string }
export const LIST_LIMIT = 300;

const CUSTOMER_STATUS: Record<string, LookupStatus> = { initiated: 'awaiting_code', otp_sent: 'awaiting_code', verified: 'successful', review: 'review', failed: 'failed', expired: 'expired' };

/**
 * Newest first: lookups run here, plus the BVN checks customers did themselves in the app.
 * Customers' NIN checks aren't kept one by one, so they can't be listed.
 */
export async function listLookups(f: ListFilter): Promise<{ rows: LookupRow[]; counts: Partial<Record<LookupType, number>>; total: number }> {
  const since = f.days ? { createdAt: { gte: new Date(Date.now() - f.days * 86_400_000) } } : {};
  const q = f.q?.trim();
  const number = q && /\d/.test(q) ? compact(q) : null;
  const like = q ? { contains: q, mode: 'insensitive' as const } : undefined;
  const words = (q ?? '').split(/\s+/).filter(Boolean);

  const staffWhere = {
    ...since,
    ...(q ? { OR: [{ name: like }, ...(number ? [{ numberHash: numberHash(number) }, ...(number.length === 4 ? [{ numberLast4: number }] : [])] : [])] } : {}),
  };
  const customerWhere = {
    ...since,
    ...(q ? {
      OR: [
        { bvnFullName: like },
        { AND: words.map((w) => ({ user: { OR: [{ firstName: { contains: w, mode: 'insensitive' as const } }, { lastName: { contains: w, mode: 'insensitive' as const } }] } })) },
        ...(number && (number.length === 4 || number.length === 11) ? [{ bvnLast4: number.slice(-4) }] : []),
      ],
    } : {}),
  };
  const wantStaff = f.source !== 'customer', wantCustomers = f.source !== 'staff';
  const [staff, groups, customers, customerCount] = await Promise.all([
    wantStaff ? prisma.identityLookup.findMany({ where: { ...staffWhere, ...(f.type ? { type: f.type } : {}) }, orderBy: { createdAt: 'desc' }, take: LIST_LIMIT }) : [],
    wantStaff ? prisma.identityLookup.groupBy({ by: ['type'], where: staffWhere, _count: { _all: true } }) : [],
    wantCustomers && (!f.type || f.type === 'bvn')
      ? prisma.bvnVerification.findMany({
        where: customerWhere, orderBy: { createdAt: 'desc' }, take: LIST_LIMIT,
        select: { id: true, status: true, bvnLast4: true, bvnFullName: true, bvnDob: true, createdAt: true, user: { select: { firstName: true, lastName: true } } },
      }) : [],
    wantCustomers ? prisma.bvnVerification.count({ where: customerWhere }) : 0,
  ]);

  const counts: Partial<Record<LookupType, number>> = {};
  for (const g of groups) counts[g.type as LookupType] = g._count._all;
  if (customerCount) counts.bvn = (counts.bvn ?? 0) + customerCount;

  const rows: LookupRow[] = [
    ...staff.map(toRow),
    ...customers.map((c): LookupRow => ({
      id: c.id, source: 'customer', type: 'bvn', number: mask(c.bvnLast4), createdAt: c.createdAt.toISOString(),
      status: statusNow({ status: CUSTOMER_STATUS[c.status] ?? 'failed', createdAt: c.createdAt }),
      name: c.bvnFullName || `${c.user.firstName} ${c.user.lastName}`.trim() || null, summary: c.bvnDob ? `Born ${c.bvnDob}` : null, by: 'Customer, in the app',
    })),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, LIST_LIMIT);
  const total = f.type ? counts[f.type] ?? 0 : Object.values(counts).reduce((s, n) => s + n, 0);
  return { rows, counts, total };
}

// ---- Banks (for account lookups) ----
let banks: { at: number; list: { name: string; code: string }[] } | null = null;
export async function lookupBanks(): Promise<{ name: string; code: string }[]> {
  if (banks && Date.now() - banks.at < 6 * 3_600_000) return banks.list;
  const r = await monoV1V3Fetch<{ banks?: { name: string; nip_code: string | null }[] }>('lookup', `${V3}/banks`);
  const list = (r.banks ?? []).filter((b) => b.nip_code).map((b) => ({ name: b.name, code: String(b.nip_code) })).sort((a, b) => a.name.localeCompare(b.name));
  if (list.length) banks = { at: Date.now(), list };
  return list;
}
