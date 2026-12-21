// ============================================================
// Paystack Direct Debit — NIBSS e-mandates on a customer's bank account, used to collect
// plan repayments. Docs: https://paystack.com/docs/payments/direct-debit/
// (request/response shapes from Paystack's OpenAPI spec, github.com/PaystackOSS/openapi)
//
// Flow:
//   1. initializeAuthorization → Paystack returns a hosted page (redirect_url) and a reference.
//      The customer picks their bank account there and confirms with a small transfer
//      (₦50, or ₦100 from banks that block smaller ones) from that account.
//   2. Webhooks: direct_debit.authorization.created (customer approved; not chargeable yet),
//      then direct_debit.authorization.active (chargeable). Paystack says the first charge
//      can take up to about 6 hours after approval.
//   3. chargeAuthorization (POST /transaction/charge_authorization) for each due repayment,
//      with that mandate's authorization_code. Bank debits finish later: charge.success
//      settles it; the daily run checks a still-pending one with GET /transaction/verify.
//
// A mandate covers one bank account. A rider can approve several (one per account): each is
// its own authorization on the same Paystack customer, and the daily run tries them in turn.
// Direct Debit has to be switched on for the business by Paystack (support@paystack.com).
// Amounts sent to Paystack are in kobo.
// ============================================================
import { getSetting } from './integration-settings';

const BASE = 'https://api.paystack.co';

export class PaystackDebitError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
    this.name = 'PaystackDebitError';
  }
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const key = await getSetting('PAYSTACK_SECRET_KEY');
  if (!key) throw new PaystackDebitError('Paystack secret key is not configured.', 503);
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: { accept: 'application/json', 'content-type': 'application/json', authorization: `Bearer ${key}` },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(45_000),
    });
  } catch (error) {
    throw new PaystackDebitError(`Paystack could not be reached: ${(error as Error).message}`, 502);
  }
  const json = (await res.json().catch(() => ({}))) as { status?: boolean; message?: string; data?: T };
  if (!res.ok || json.status === false) {
    throw new PaystackDebitError(json.message || `Paystack returned HTTP ${res.status}`, res.status >= 500 ? 502 : res.status || 502);
  }
  return json.data as T;
}

/** Start a mandate. Returns Paystack's page where the customer picks and confirms their account. */
export function initializeAuthorization(input: { email: string; callbackUrl: string }) {
  return call<{ redirect_url: string; access_code: string; reference: string }>('POST', '/customer/authorization/initialize', {
    email: input.email,
    channel: 'direct_debit',
    callback_url: input.callbackUrl,
  });
}

// Banks Paystack could debit on 21 Dec 2026: shown if its live list can't be read.
const KNOWN_DEBIT_BANKS = [
  'Access Bank', 'Citibank Nigeria', 'Ecobank Nigeria', 'Fidelity Bank', 'First Bank of Nigeria', 'First City Monument Bank', 'Globus Bank',
  'Keystone Bank', 'Parallex Bank', 'Polaris Bank', 'PremiumTrust Bank', 'Providus Bank', 'Stanbic IBTC Bank', 'Standard Chartered Bank',
  'Sterling Bank', 'Suntrust Bank', 'Titan Bank', 'Union Bank of Nigeria', 'United Bank For Africa', 'Unity Bank', 'Wema Bank', 'Zenith Bank',
];
let debitBanks: { until: number; names: string[] } | null = null;

/** Names of the banks a direct debit can be set up on (Paystack's public list, kept for a day). Never throws. */
export async function directDebitBanks(): Promise<string[]> {
  if (debitBanks && Date.now() < debitBanks.until) return debitBanks.names;
  try {
    const res = await fetch(`${BASE}/bank?country=nigeria`, { signal: AbortSignal.timeout(5_000) });
    const json = (await res.json()) as { data?: { name: string; active?: boolean; is_deleted?: boolean; available_for_direct_debit?: boolean }[] };
    const names = (json.data ?? []).filter((b) => b.available_for_direct_debit && b.active !== false && !b.is_deleted).map((b) => b.name).sort();
    if (!res.ok || !names.length) throw new Error('No direct debit banks in the list');
    debitBanks = { until: Date.now() + 24 * 3600_000, names };
  } catch {
    // Keep what we have and try again in 10 minutes.
    debitBanks = { until: Date.now() + 10 * 60_000, names: debitBanks?.names ?? KNOWN_DEBIT_BANKS };
  }
  return debitBanks.names;
}

export interface PaystackAuthorizationStatus {
  /** pending (not approved / not chargeable yet) or failed (start again with a new reference). */
  status?: string;
  authorization_code?: string;
  channel?: string;
  bank?: string;
  active?: boolean;
  customer?: { code?: string; email?: string };
}

/**
 * Where an authorisation request stands (use the reference from initializeAuthorization).
 * Not active yet: data.status is pending or failed. A failed reference can't be reused.
 */
export const verifyAuthorization = (reference: string) =>
  call<PaystackAuthorizationStatus>('GET', `/customer/authorization/verify/${encodeURIComponent(reference)}`);

export interface PaystackMandateAuthorization {
  status?: string; // pending | active | revoked
  authorization_code?: string;
  account_number?: string;
  bank_name?: string | null;
  bank_code?: string;
}

/** Every direct-debit mandate on a Paystack customer (code or numeric id), with the account each covers. */
export async function customerMandates(customer: string): Promise<PaystackMandateAuthorization[]> {
  let id = customer;
  if (!/^\d+$/.test(customer)) {
    const c = await call<{ id?: number }>('GET', `/customer/${encodeURIComponent(customer)}`);
    if (!c?.id) return [];
    id = String(c.id);
  }
  const list = await call<PaystackMandateAuthorization[]>('GET', `/customer/${encodeURIComponent(id)}/directdebit-mandate-authorizations`);
  return Array.isArray(list) ? list : [];
}

/** Stop a mandate (e.g. staff end it). */
export const deactivateAuthorization = (authorizationCode: string) =>
  call<unknown>('POST', '/customer/authorization/deactivate', { authorization_code: authorizationCode });

export interface PaystackDebitResult {
  status?: string; // success | processing | pending | ongoing | failed | abandoned | reversed
  reference?: string;
  amount?: number; // kobo
  gateway_response?: string;
}

/** Debit one mandate. The answer is often "pending": charge.success (or the daily check) settles it. */
export function chargeAuthorization(input: { authorizationCode: string; email: string; amountNaira: number; reference: string; metadata?: Record<string, unknown> }) {
  return call<PaystackDebitResult>('POST', '/transaction/charge_authorization', {
    authorization_code: input.authorizationCode,
    email: input.email,
    amount: Math.round(input.amountNaira * 100),
    reference: input.reference,
    ...(input.metadata ? { metadata: input.metadata } : {}),
  });
}

/** Look up a debit we started (for one still pending a day later). */
export const verifyDebit = (reference: string) =>
  call<PaystackDebitResult>('GET', `/transaction/verify/${encodeURIComponent(reference)}`);

/**
 * DandoEV's service charge on every Paystack direct debit (naira): debited on top of the
 * payment due. Paystack takes its own fee from what it collects; this stays with DandoEV.
 */
export const DIRECT_DEBIT_SERVICE_CHARGE = 50;

/** References of our Paystack direct debits start with this, so they can't be mixed up with card or top-up payments. */
export const PAYSTACK_DEBIT_PREFIX = 'DDP';

/** Our mandate status, from Paystack's mandate status or an authorisation (webhook / verify). */
export function paystackMandateStatus(input: { mandateStatus?: string | null; active?: boolean | null; event?: string | null; hasAuthorization?: boolean; setupStatus?: string | null }): string | null {
  const s = (input.mandateStatus || '').toLowerCase();
  // Verify Authorization says the set-up itself failed (no mandate was made).
  if ((input.setupStatus || '').toLowerCase() === 'failed' && !input.hasAuthorization && input.active !== true) return 'failed';
  if (s === 'revoked' || s === 'inactive' || s === 'cancelled') return 'cancelled';
  if (s === 'active' || input.active === true || input.event === 'direct_debit.authorization.active') return 'ready';
  if (s === 'pending' || input.event === 'direct_debit.authorization.created' || input.hasAuthorization) return 'approved';
  return null;
}

/**
 * Charge result → what the daily run does next. A bank debit usually answers "processing"
 * (or "pending") first; charge.success, or Verify Transaction later, gives the outcome.
 */
export function debitOutcome(status?: string | null): 'success' | 'failed' | 'pending' {
  const s = (status || '').toLowerCase();
  if (s === 'success') return 'success';
  if (['failed', 'abandoned', 'reversed'].includes(s)) return 'failed';
  return 'pending';
}

/**
 * The fields we need from a direct_debit.authorization.* webhook. The details may sit at the
 * top of `data` or inside `data.authorization`, so both are read.
 */
export function mandateEventFields(data: Record<string, unknown>) {
  const a = (data.authorization && typeof data.authorization === 'object' ? data.authorization : {}) as Record<string, unknown>;
  const c = (data.customer && typeof data.customer === 'object' ? data.customer : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const active = typeof a.active === 'boolean' ? a.active : typeof data.active === 'boolean' ? data.active : null;
  return {
    reference: str(data.reference) ?? str(a.reference),
    authorizationCode: str(a.authorization_code) ?? str(data.authorization_code),
    bank: str(a.bank) ?? str(data.bank),
    last4: str(a.last4) ?? str(data.last4) ?? (str(a.account_number) ?? str(data.account_number))?.slice(-4) ?? null,
    active,
    customerCode: str(c.customer_code),
    email: str(c.email),
  };
}
