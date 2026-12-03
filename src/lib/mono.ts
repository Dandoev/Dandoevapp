// ============================================================
// Mono – KYC Identity & Bank Statement Integration
// Docs: https://docs.mono.co
// ============================================================
import logger from './logger';

const MONO_API_BASE = 'https://api.withmono.com/v2';
import { getSetting } from './integration-settings';

// ---- Shared fetch helper ----
async function monoFetch<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const res = await fetch(`${MONO_API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'mono-sec-key': (await getSetting('MONO_SECRET_KEY')) ?? '',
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

  const txns = res.data;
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
  const secret = await getSetting('MONO_WEBHOOK_SECRET');
  if (!secret) return false; // never accept webhooks signed with an empty key
  const hash = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(signatureHeader));
  } catch {
    return false;
  }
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
  const monoSecret = await getSetting('MONO_SECRET_KEY');
  if (!monoSecret) {
    throw new MonoLookupError('MONO_SECRET_KEY is not configured', 503);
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
