// ============================================================
// Mono – KYC Identity & Bank Statement Integration
// Docs: https://docs.mono.co
// ============================================================
import logger from './logger';

const MONO_API_BASE = 'https://api.withmono.com/v2';
import { getSetting } from './integration-settings';

export type MonoScope = 'connect' | 'lookup' | 'prove' | 'payments';

/**
 * Resolves the Mono secret key for a given product scope, respecting
 * NEXT_PUBLIC_MONO_ENVIRONMENT (`sandbox` vs `live`) and falling back to
 * legacy MONO_SECRET_KEY if scope-specific keys are not configured.
 */
export async function getMonoSecretKey(scope: MonoScope): Promise<string> {
  const env = (await getSetting('NEXT_PUBLIC_MONO_ENVIRONMENT'))?.toLowerCase();
  const isSandbox = env === 'sandbox';

  const candidatesByScope: Record<MonoScope, string[]> = {
    connect: isSandbox
      ? ['MONO_SANDBOX_CONNECT_SECRET_KEY', 'MONO_CONNECT_SECRET_KEY', 'MONO_SECRET_KEY']
      : ['MONO_CONNECT_SECRET_KEY', 'MONO_SECRET_KEY', 'MONO_SANDBOX_CONNECT_SECRET_KEY'],
    lookup: isSandbox
      ? ['MONO_SANDBOX_LOOKUP_SECRET_KEY', 'MONO_LOOKUP_SECRET_KEY', 'MONO_SECRET_KEY']
      : ['MONO_LOOKUP_SECRET_KEY', 'MONO_SECRET_KEY', 'MONO_SANDBOX_LOOKUP_SECRET_KEY'],
    prove: isSandbox
      ? ['MONO_SANDBOX_PROVE_SECRET_KEY', 'MONO_PROVE_SECRET_KEY', 'MONO_SECRET_KEY']
      : ['MONO_PROVE_SECRET_KEY', 'MONO_SECRET_KEY', 'MONO_SANDBOX_PROVE_SECRET_KEY'],
    payments: isSandbox
      ? ['MONO_SANDBOX_PAYMENTS_SECRET_KEY', 'MONO_PAYMENTS_SECRET_KEY', 'MONO_SECRET_KEY']
      : ['MONO_PAYMENTS_SECRET_KEY', 'MONO_SECRET_KEY', 'MONO_SANDBOX_PAYMENTS_SECRET_KEY'],
  };

  for (const keyName of candidatesByScope[scope]) {
    const val = await getSetting(keyName);
    if (val) return val;
  }
  return '';
}

// ---- Shared fetch helper ----
async function monoFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const monoSecret = await getMonoSecretKey('connect');
  const res = await fetch(`${MONO_API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'mono-sec-key': monoSecret,
      ...(options.headers || {}),
    },
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Mono API error [${res.status}]: ${body}`);
  }

  return res.json() as Promise<T>;
}

// ---- Types ----
export interface MonoIdentity {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  gender?: string;
  dob?: string;
  bvn?: string;
  addressLine1?: string;
  addressLine2?: string;
}

export interface MonoTransaction {
  id: string;
  amount: number;
  date: string;
  narration: string;
  type: 'debit' | 'credit';
  balance: number;
}

/**
 * Mono sometimes returns the same transaction more than once under different ids (seen: every
 * transaction three times). Same date, amount, narration and running balance = the same transaction.
 */
export function uniqueTransactions<T extends { date: string; amount: number; narration?: string; balance?: number | null; type?: string }>(txns: T[]): T[] {
  const seen = new Set<string>();
  return txns.filter((t) => {
    const key = `${t.date}|${t.type}|${t.amount}|${t.narration ?? ''}|${t.balance ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export interface MonoStatementSummary {
  averageMonthlyDebit: number;
  averageMonthlyCredit: number;
  totalDebits: number;
  totalCredits: number;
  monthsAnalysed: number;
  transactions: MonoTransaction[];
}

/**
 * Step 1: Exchange a public auth-code (from Mono Connect widget) for an account_id.
 * Called after the user completes the Connect flow on the frontend.
 */
export async function exchangeMonoToken(code: string): Promise<{ id: string }> {
  logger.info({ code }, 'Exchanging Mono public token');
  return monoFetch('/accounts/auth', {
    method: 'POST',
    body: JSON.stringify({ code }),
  });
}

/**
 * Step 2: Retrieve the identity/KYC data for a linked account.
 */
export async function getMonoIdentity(accountId: string): Promise<MonoIdentity> {
  logger.info({ accountId }, 'Fetching Mono identity');
  const res = await monoFetch<{ data: MonoIdentity }>(`/accounts/${accountId}/identity`);
  return res.data;
}

/**
 * Step 3: Retrieve a 6-month bank statement summary for credit decisioning.
 */
export async function getMonoStatement(
  accountId: string,
  months: number = 6
): Promise<MonoStatementSummary> {
  logger.info({ accountId, months }, 'Fetching Mono bank statement');

  const period = `last${months}months`;
  const res = await monoFetch<{ data: MonoTransaction[] }>(
    `/accounts/${accountId}/transactions?period=${period}&paginate=false`
  );

  // Mono leaves `data` out entirely when the account has no transactions in the period.
  const txns = uniqueTransactions(Array.isArray(res.data) ? res.data : []);
  const debits = txns.filter((t) => t.type === 'debit');
  const credits = txns.filter((t) => t.type === 'credit');

  const totalDebits = debits.reduce((s, t) => s + t.amount, 0);
  const totalCredits = credits.reduce((s, t) => s + t.amount, 0);

  return {
    averageMonthlyDebit: totalDebits / months,
    averageMonthlyCredit: totalCredits / months,
    totalDebits,
    totalCredits,
    monthsAnalysed: months,
    transactions: txns,
  };
}

/**
 * Verify a Mono webhook signature.
 */
export async function verifyMonoSignature(rawBody: string, signatureHeader: string): Promise<boolean> {
  const crypto = require('crypto');
  if (!signatureHeader) return false;
  const secretKeys = [
    'MONO_WEBHOOK_SECRET',
    'MONO_CONNECT_WEBHOOK_SECRET',
    'MONO_LOOKUP_WEBHOOK_SECRET',
    'MONO_PAYMENTS_WEBHOOK_SECRET',
    'MONO_PROVE_WEBHOOK_SECRET',
  ];
  const secrets = (await Promise.all(secretKeys.map((k) => getSetting(k)))).filter(
    (v): v is string => Boolean(v)
  );
  if (secrets.length === 0) return false; // never accept webhooks signed with an empty key
  const same = (a: string, b: string) => {
    const x = Buffer.from(a), y = Buffer.from(b);
    return x.length === y.length && crypto.timingSafeEqual(x, y);
  };
  // Mono sends the webhook secret itself in the mono-webhook-secret header. An HMAC-SHA512
  // of the body is also accepted, for older integrations.
  return secrets.some((secret) => {
    const hash = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
    return same(signatureHeader, secret) || same(signatureHeader, hash);
  });
}

// ============================================================
// BVN Lookup (NIBSS iGree consent) — https://docs.mono.co/docs/lookup/bvn-igree
// 1. initiate → session_id + where the code can be sent
// 2. verify   → Mono sends a one-time code to the chosen phone/email
// 3. details  → identity on the BVN record, after the customer enters the code
// Every step is billed by Mono, including failed lookups (non-200 responses excepted).
// Sandbox and live use the same host; the secret key decides which.
// ============================================================

const MONO_LOOKUP_BASE = 'https://api.withmono.com/v3/lookup/bvn';

export class MonoLookupError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = 'MonoLookupError';
  }
}

async function monoLookupFetch<T>(path: string, body: object, sessionId?: string): Promise<T> {
  const monoSecret = await getMonoSecretKey('lookup');
  if (!monoSecret) {
    throw new MonoLookupError('Mono Lookup secret key is not configured', 503);
  }

  const res = await fetch(`${MONO_LOOKUP_BASE}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'mono-sec-key': monoSecret,
      ...(sessionId ? { 'x-session-id': sessionId } : {}),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });

  const json = (await res.json().catch(() => ({}))) as { status?: string; message?: string; data?: T };
  if (!res.ok || json.status === 'failed') {
    throw new MonoLookupError(json.message || `Mono lookup failed with HTTP ${res.status}`, res.status);
  }
  return json.data as T;
}

export type BvnOtpMethod = 'phone' | 'phone_1' | 'alternate_phone' | 'email';

export interface BvnLookupMethod {
  method: BvnOtpMethod;
  hint: string; // masked phone or email, e.g. "080****1234"
}

export interface BvnIdentity {
  first_name?: string;
  last_name?: string;
  middle_name?: string;
  dob?: string;
  phone_number?: string;
  phone_number_2?: string;
  email?: string;
  gender?: string;
  state_of_origin?: string;
  bvn?: string;
  nin?: string;
  nationality?: string;
  address?: string;
  registration_date?: string;
  lga_of_origin?: string;
  lga_of_Residence?: string;
  marital_status?: string;
  watch_listed?: string | boolean;
  photoId?: string; // base64 image — not stored by DandoEv
}

/** Step 1: start a lookup. The session is valid for 10 minutes. */
export async function initiateBvnLookup(bvn: string): Promise<{ session_id: string; methods: BvnLookupMethod[] }> {
  logger.info({ bvnLast4: bvn.slice(-4) }, 'Initiating Mono BVN lookup');
  return monoLookupFetch('/initiate', { bvn, scope: 'identity' });
}

/** Step 2: send the one-time code to the chosen contact. */
export async function sendBvnLookupOtp(sessionId: string, method: BvnOtpMethod, phoneNumber?: string): Promise<void> {
  await monoLookupFetch('/verify', { method, ...(method === 'alternate_phone' ? { phone_number: phoneNumber } : {}) }, sessionId);
}

/** Step 3: exchange the customer's code for the identity on the BVN record. */
export async function fetchBvnLookupDetails(sessionId: string, otp: string): Promise<BvnIdentity> {
  return monoLookupFetch('/details', { otp }, sessionId);
}

// ============================================================
// Account linking (hosted Mono Connect) + Creditworthiness
// Docs: https://docs.mono.co/docs/financial-data/connect-link
//       https://docs.mono.co/api/bank-data/accounts/credit-worthiness
// 1. initiate   → mono_url the customer opens to log in to their bank
// 2. webhook mono.events.account_connected → account id (matched by meta.ref)
// 3. webhook mono.events.account_updated   → data_status AVAILABLE / PARTIAL
// 4. creditworthiness request → result arrives as
//    webhook mono.events.account_credit_worthiness
// Amounts sent to and received from Mono are in kobo.
// ============================================================

/** Step 1: a hosted page where the customer links their bank account. */
export async function initiateAccountLink(input: {
  name: string;
  email: string;
  ref: string;
  redirectUrl: string;
}): Promise<{ mono_url: string; customer?: string }> {
  const res = await monoFetch<{ data: { mono_url: string; customer?: string } }>('/accounts/initiate', {
    method: 'POST',
    body: JSON.stringify({
      customer: { name: input.name, email: input.email },
      meta: { ref: input.ref },
      scope: 'auth',
      redirect_url: input.redirectUrl,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  return res.data;
}

export interface CreditworthinessRequest {
  bvn: string;
  principalKobo: number;
  interestRate: number;
  termMonths: number;
  /** Also check the credit bureaus for debts owed elsewhere (billed separately by Mono). */
  runCreditCheck: boolean;
}

/** Asks Mono to assess the account. The answer comes later by webhook. */
/**
 * The linked account as Mono last read it: bank, account number, and balance (in naira).
 * Uses the account details endpoint (data from Mono's last sync, as shown in the Mono app),
 * not a real-time balance refresh.
 */
export async function getMonoAccountSummary(accountId: string): Promise<{
  bankName: string | null; accountName: string | null; accountLast4: string | null; type: string | null;
  balance: number | null; currency: string; dataStatus: string | null;
}> {
  const res = await monoFetch<{ data?: MonoRawAccount & { account?: MonoRawAccount; meta?: { data_status?: string } } }>(`/accounts/${encodeURIComponent(accountId)}`, { signal: AbortSignal.timeout(15_000) });
  const d = res.data ?? {};
  const a: MonoRawAccount = d.account ?? d; // v2 wraps the account; tolerate the flat shape too
  const kobo = a.balance ?? a.available_balance ?? null;
  const number = a.account_number ?? a.accountNumber ?? null;
  return {
    bankName: a.institution?.name ?? null,
    accountName: a.name ?? null,
    accountLast4: number ? String(number).slice(-4) : null,
    type: a.type ?? null,
    balance: typeof kobo === 'number' ? kobo / 100 : kobo != null && !Number.isNaN(Number(kobo)) ? Number(kobo) / 100 : null,
    currency: a.currency ?? 'NGN',
    dataStatus: d.meta?.data_status ?? null,
  };
}

/** An account as Mono's v2 API returns it (only the fields we read). */
interface MonoRawAccount {
  id?: string; _id?: string; name?: string; account_number?: string; accountNumber?: string; currency?: string;
  balance?: number | string | null; available_balance?: number | string | null; type?: string; status?: string;
  institution?: { name?: string }; customer?: { name?: string; email?: string };
}

export interface MonoConnectedAccount {
  id: string; name: string | null; accountNumber: string | null; currency: string; balance: number | null;
  type: string | null; status: string | null; bankName: string | null; customerName: string | null; customerEmail: string | null;
}

/** Every bank account connected to our Mono app (as on Mono's "Connected accounts"), all pages. */
export async function listMonoAccounts(maxPages = 10): Promise<{ accounts: MonoConnectedAccount[]; total: number }> {
  const accounts: MonoConnectedAccount[] = [];
  let total = 0;
  for (let page = 1; page <= maxPages; page++) {
    const res = await monoFetch<{ data?: MonoRawAccount[]; meta?: { total?: number; next?: string | null } }>(`/accounts?page=${page}`, { signal: AbortSignal.timeout(15_000) });
    for (const a of res.data ?? []) {
      const kobo = a.balance;
      accounts.push({
        id: String(a.id ?? a._id),
        name: a.name ?? null,
        accountNumber: a.account_number ?? null,
        currency: a.currency ?? 'NGN',
        balance: kobo != null && !Number.isNaN(Number(kobo)) ? Number(kobo) / 100 : null,
        type: a.type ?? null,
        status: a.status ?? null,
        bankName: a.institution?.name ?? null,
        customerName: a.customer?.name ?? null,
        customerEmail: a.customer?.email ?? null,
      });
    }
    total = res.meta?.total ?? accounts.length;
    if (!res.meta?.next) break;
  }
  return { accounts, total };
}

export async function requestCreditworthiness(accountId: string, r: CreditworthinessRequest): Promise<void> {
  await monoFetch(`/accounts/${encodeURIComponent(accountId)}/creditworthiness`, {
    method: 'POST',
    headers: { accept: 'application/json' },
    body: JSON.stringify({
      bvn: r.bvn,
      principal: r.principalKobo,
      interest_rate: r.interestRate,
      term: r.termMonths,
      run_credit_check: r.runCreditCheck,
    }),
    signal: AbortSignal.timeout(20_000),
  });
}

/** data of the mono.events.account_credit_worthiness webhook. */
export interface CreditworthinessResult {
  status: 'successful' | 'failed';
  account: string;
  message?: string;
  months_assessed?: { start?: string; end?: string };
  summary?: { can_afford?: boolean; monthly_payment?: number };
  debt?: {
    credit_check?: boolean;
    total_debt?: number;
    debt_by_institution?: { institution: string; amount_owed: number }[];
  };
}

/**
 * Average money paid into an account per month (in kobo, as Mono sends amounts), over the
 * months Mono assessed, or the last 6 months. Used to suggest a plan the customer can afford
 * when Mono says they can't afford the one they chose.
 */
export async function getMonthlyInflowKobo(accountId: string, from?: Date | null, to?: Date | null): Promise<number | null> {
  const res = await monoFetch<{ data?: { amount: number; type: string; date: string; narration?: string; balance?: number }[] }>(
    `/accounts/${accountId}/transactions?paginate=false&type=credit`
  );
  const end = to && !isNaN(+to) ? to : new Date();
  const start = from && !isNaN(+from) ? from : new Date(end.getTime() - 182 * 86_400_000);
  const credits = uniqueTransactions(res.data ?? []).filter((t) => {
    if (t.type !== 'credit' || typeof t.amount !== 'number') return false;
    const d = new Date(t.date);
    return d >= start && d <= end;
  });
  if (credits.length === 0) return null;
  const months = Math.max(1, (end.getTime() - start.getTime()) / (30 * 86_400_000));
  return Math.round(credits.reduce((s, t) => s + t.amount, 0) / months);
}

// ============================================================
// Mono Lookup — NIN & House Address Verification
// Docs: https://docs.mono.co/api/lookup/nin
//       https://docs.mono.co/api/lookup/house-address
// ============================================================

const MONO_V3_LOOKUP = 'https://api.withmono.com/v3/lookup';
const MONO_PROVE_BASE = 'https://api.withmono.com/v1/prove';

export const MONO_DISCO_CODES = [
  'IKEJA',
  'EKO',
  'ABUJA',
  'IBADAN',
  'ENUGU',
  'PH',
  'JOS',
  'KADUNA',
  'KANO',
  'YOLA',
  'BENIN',
  'ABA',
] as const;

export type MonoDiscoCode = (typeof MONO_DISCO_CODES)[number];

export async function monoEnabled(): Promise<boolean> {
  const [lookup, prove] = await Promise.all([
    getMonoSecretKey('lookup'),
    getMonoSecretKey('prove'),
  ]);
  return Boolean(lookup || prove);
}

export async function monoV1V3Fetch<T>(
  scope: MonoScope,
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const monoSecret = await getMonoSecretKey(scope);
  if (!monoSecret) {
    throw new MonoLookupError(`Mono ${scope} secret key is not configured`, 503);
  }
  const res = await fetch(url, {
    ...options,
    headers: {
      accept: 'application/json',
      'Content-Type': 'application/json',
      'mono-sec-key': monoSecret,
      ...(options.headers || {}),
    },
    signal: options.signal ?? AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as { status?: string; message?: string; data?: T };
  if (!res.ok || json.status === 'failed') {
    throw new MonoLookupError(json.message || `Mono request failed with HTTP ${res.status}`, res.status);
  }
  return (json.data ?? json) as T;
}

export interface MonoNinIdentity {
  first_name?: string;
  firstname?: string;
  middle_name?: string;
  middlename?: string;
  last_name?: string;
  surname?: string;
  full_name?: string;
  dob?: string;
  birthdate?: string;
  date_of_birth?: string;
  gender?: string;
  phone_number?: string;
  telephoneno?: string;
  email?: string;
  nin?: string;
  residence_address?: string;
  residence_state?: string;
  residence_town?: string;
  photo?: string | null;
}

/** Look up a customer's 11-digit NIN directly via Mono Lookup v3. */
export async function lookupNin(nin: string, dateOfBirth?: string): Promise<MonoNinIdentity | null> {
  logger.info({ ninLast4: nin.slice(-4) }, 'Looking up NIN via Mono');
  try {
    return await monoV1V3Fetch<MonoNinIdentity>('lookup', `${MONO_V3_LOOKUP}/nin`, {
      method: 'POST',
      body: JSON.stringify({
        nin,
        ...(dateOfBirth ? { date_of_birth: dateOfBirth } : {}),
      }),
    });
  } catch (err) {
    if (err instanceof MonoLookupError && err.status === 404) return null;
    throw err;
  }
}

export function ninFullName(r: MonoNinIdentity | null | undefined): string {
  if (!r) return '';
  if (r.full_name?.trim()) return r.full_name.trim();
  const first = r.first_name ?? r.firstname;
  const middle = r.middle_name ?? r.middlename;
  const last = r.last_name ?? r.surname;
  return [first, middle, last].filter(Boolean).join(' ').trim();
}

export function parseMonoRecordDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const v = value.trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) {
    const d = new Date(`${v.slice(0, 10)}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const dmy = v.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const d = new Date(`${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}T00:00:00Z`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const parsed = new Date(v);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export interface MonoAddressResult {
  verified: boolean;
  house_address?: string;
  house_owner?: string;
  confidence_level?: number;
  disco_code?: string;
}

/** Verify a physical Nigerian house address via Mono House Address Lookup. */
export async function verifyHouseAddress(input: {
  meterNumber: string;
  address: string;
  discoCode: string;
}): Promise<MonoAddressResult> {
  logger.info({ discoCode: input.discoCode, meterLast4: input.meterNumber.slice(-4) }, 'Verifying house address via Mono');
  return monoV1V3Fetch<MonoAddressResult>('lookup', `${MONO_V3_LOOKUP}/address`, {
    method: 'POST',
    body: JSON.stringify({
      meter_number: input.meterNumber.trim(),
      address: input.address.trim(),
      disco_code: input.discoCode.trim().toUpperCase(),
    }),
  });
}

// ============================================================
// Mono Prove — End-to-End KYC & Live Selfie Liveness Check
// Docs: https://docs.mono.co/api/prove/initiate
// ============================================================

export interface MonoProveInitiateInput {
  customer: {
    name: string;
    phone?: string;
    address?: string;
    email?: string;
    identity?: {
      type: 'nin' | 'bvn';
      number: string;
    };
  };
  reference: string;
  redirectUrl: string;
  kycLevel?: 'tier_1' | 'tier_2' | 'tier_3' | 'custom';
  identities?: Array<'bvn' | 'nin' | 'address' | 'passport' | 'drivers_license'>;
  bankAccounts?: boolean;
}

export interface MonoProveSession {
  id?: string;
  mono_url: string;
  reference?: string;
  status?: string;
}

export interface MonoProveCustomer {
  id?: string;
  reference?: string;
  status?: string;
  kyc_level?: string;
  reason?: string;
  is_blacklisted?: boolean;
  liveness_passed?: boolean;
  face_match?: boolean;
  customer?: {
    name?: string;
    first_name?: string;
    last_name?: string;
    email?: string;
    phone?: string;
    dob?: string;
    date_of_birth?: string;
    address?: string;
  };
  identities?: {
    nin?: MonoNinIdentity & { verified?: boolean; number?: string };
    bvn?: BvnIdentity & { verified?: boolean };
  };
}

export async function initiateMonoProve(input: MonoProveInitiateInput): Promise<MonoProveSession> {
  logger.info({ ref: input.reference, kycLevel: input.kycLevel ?? 'custom' }, 'Initiating Mono Prove session');
  const payload: Record<string, unknown> = {
    customer: input.customer,
    reference: input.reference,
    redirect_url: input.redirectUrl,
    kyc_level: input.kycLevel ?? 'custom',
    bank_accounts: input.bankAccounts ?? false,
  };
  if ((input.kycLevel ?? 'custom') === 'custom') {
    payload.identities = input.identities ?? ['nin'];
  }
  return monoV1V3Fetch<MonoProveSession>('prove', `${MONO_PROVE_BASE}/initiate`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchMonoProveCustomer(reference: string): Promise<MonoProveCustomer> {
  return monoV1V3Fetch<MonoProveCustomer>('prove', `${MONO_PROVE_BASE}/customers/${encodeURIComponent(reference)}`, {
    method: 'GET',
  });
}

// ---- Bank statement as a PDF (Mono Connect) ----
// GET /v2/accounts/{id}/statement?period=lastNmonths&output=pdf starts a job (1–12 months);
// GET /v2/accounts/{id}/statement/jobs/{jobId} says when it's built and where the PDF is.

export interface MonoStatementPdfJob {
  jobId: string | null;
  /** Mono's word for it, upper-cased: BUILDING, COMPLETE, FAILED… */
  status: string;
  /** Where Mono put the PDF, once built. */
  path: string | null;
}

function readStatementJob(raw: unknown): MonoStatementPdfJob {
  const r = (raw ?? {}) as { data?: Record<string, unknown>; status?: unknown };
  const d = (r.data ?? r) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  return {
    jobId: d.id ?? d.job_id ?? d.jobId ?? null,
    status: String(d.status ?? r.status ?? '').toUpperCase(),
    path: d.path ?? d.url ?? d.pdf ?? null,
  };
}

export async function requestMonoStatementPdf(accountId: string, months = 6): Promise<MonoStatementPdfJob> {
  const m = Math.min(12, Math.max(1, Math.round(months)));
  logger.info({ accountId, months: m }, 'Requesting Mono statement PDF');
  return readStatementJob(await monoFetch<unknown>(`/accounts/${encodeURIComponent(accountId)}/statement?period=last${m}months&output=pdf`));
}

export async function getMonoStatementPdfJob(accountId: string, jobId: string): Promise<MonoStatementPdfJob> {
  return readStatementJob(await monoFetch<unknown>(`/accounts/${encodeURIComponent(accountId)}/statement/jobs/${encodeURIComponent(jobId)}`));
}

/** The PDF itself, fetched with our key so staff never need Mono's link. Only Mono's own hosts. */
export async function downloadMonoStatementPdf(path: string): Promise<ArrayBuffer> {
  const url = new URL(path);
  if (url.protocol !== 'https:' || !/(^|\.)withmono\.com$|(^|\.)mono\.co$|\.amazonaws\.com$/.test(url.hostname)) {
    throw new Error('Unexpected statement location');
  }
  const res = await fetch(url, {
    headers: url.hostname.endsWith('withmono.com') ? { 'mono-sec-key': await getMonoSecretKey('connect') } : {},
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Could not download the statement (HTTP ${res.status})`);
  return res.arrayBuffer();
}

// ---- Driver's licence (Mono Lookup v3) ----
export interface DriversLicenceInput {
  licenseNumber: string;
  /** YYYY-MM-DD */
  dateOfBirth: string;
  firstName: string;
  lastName: string;
}

/** Look up a Nigerian driver's licence (FRSC record) via Mono. Billed per call. null = not found. */
export async function lookupDriversLicence(input: DriversLicenceInput): Promise<Record<string, unknown> | null> {
  logger.info({ licenceLast4: input.licenseNumber.slice(-4) }, "Looking up driver's licence via Mono");
  try {
    return await monoV1V3Fetch<Record<string, unknown>>('lookup', `${MONO_V3_LOOKUP}/driver_license`, {
      method: 'POST',
      body: JSON.stringify({
        license_number: input.licenseNumber,
        date_of_birth: input.dateOfBirth,
        first_name: input.firstName,
        last_name: input.lastName,
      }),
    });
  } catch (err) {
    if (err instanceof MonoLookupError && err.status === 404) return null;
    throw err;
  }
}
