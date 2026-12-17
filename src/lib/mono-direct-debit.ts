// ============================================================
// Mono Direct Debit — e-mandates on the customer's bank account, used to collect
// BNPL repayments. Docs: https://docs.mono.co/docs/payments/direct-debit/overview
//
// Flow:
//   1. initiateMandate → Mono returns a hosted link (mono_url). The customer picks their
//      bank account and authorises the mandate with a ₦50 transfer from that account.
//   2. Webhooks: events.mandates.created / approved / ready / rejected / expired.
//      Debits are only possible once the mandate is "ready" (5 min – 24 h after approval).
//   3. debitMandate for each due repayment. The result arrives as
//      events.mandates.debit.successful / failed (it may also be immediate).
// Amounts sent to Mono are in kobo.
// ============================================================
import crypto from 'crypto';
import { getMonoSecretKey } from './mono';
import { getSetting } from './integration-settings';
import logger from './logger';

const BASE = 'https://api.withmono.com';

export class MonoDebitError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
    this.name = 'MonoDebitError';
  }
}

async function call<T>(method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown): Promise<T> {
  const key = await getMonoSecretKey('payments');
  if (!key) throw new MonoDebitError('Mono Payments secret key is not configured.', 503);
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { accept: 'application/json', 'content-type': 'application/json', 'mono-sec-key': key },
    body: body === undefined ? undefined : JSON.stringify(body),
    // Mono can take a while to start a mandate (it talks to the bank first): give it a minute.
    signal: AbortSignal.timeout(method === 'POST' ? 60_000 : 30_000),
  });
  const json = (await res.json().catch(() => ({}))) as { status?: string; message?: string; data?: T };
  if (!res.ok || json.status === 'failed' || json.status === 'error') {
    throw new MonoDebitError(json.message || `Mono returned HTTP ${res.status}`, res.status >= 500 ? 502 : res.status);
  }
  return (json.data ?? (json as unknown)) as T;
}

/** Mono references: letters and digits only, kept short. */
export function monoReference(prefix: string, id: string): string {
  return `${prefix}${id}`.replace(/[^A-Za-z0-9]/g, '').slice(0, 40);
}

/**
 * A fresh, unique reference for Mono Payments (mandates and debits). Mono's payments API
 * refuses references longer than 24 characters with a bare "Validation error" (tested
 * 2026-12-17: 24 accepted, 30 and 35 refused), so: prefix + time (base 36) + random, 24 max.
 */
export function monoPaymentReference(prefix: string): string {
  const time = Date.now().toString(36).toUpperCase();
  const random = crypto.randomUUID().replace(/-/g, '').toUpperCase();
  return `${prefix}${time}${random}`.replace(/[^A-Za-z0-9]/g, '').slice(0, 24);
}

const ymd = (d: Date) => d.toISOString().slice(0, 10);

export interface MonoMandate {
  id?: string; // webhooks can arrive without it (matched by reference instead)
  status?: string;
  approved?: boolean;
  ready_to_debit?: boolean;
  reference?: string;
  account_number?: string;
  account_name?: string;
  bank?: string;
  message?: string;
}

/**
 * Mono Sweep (https://docs.mono.co/docs/payments/direct-debit/mono-sweep/overview): one
 * mandate that also covers the customer's other bank accounts linked to their BVN. Mono
 * debits the primary account first and, if it is short, an approved linked account.
 * Used by default; set MONO_MANDATE_TYPE=emandate to use single-account mandates. If Mono
 * refuses a sweep mandate (e.g. not enabled for the business), a single-account one is used.
 */
async function preferredMandateType(): Promise<'sweep' | 'emandate'> {
  return ((await getSetting('MONO_MANDATE_TYPE'))?.trim().toLowerCase() === 'emandate') ? 'emandate' : 'sweep';
}

/** Start a variable mandate (sweep by default). Returns the hosted authorisation link. */
export async function initiateMandate(input: {
  reference: string;
  amountLimitNaira: number;
  startDate: Date;
  endDate: Date;
  description: string;
  redirectUrl: string;
  customer: { name: string; email: string; phone?: string | null; bvn?: string | null; address?: string | null };
}): Promise<{ monoUrl: string; mandateId: string | null; mandateType: 'sweep' | 'emandate' }> {
  const preferred = await preferredMandateType();
  const start = (mandateType: 'sweep' | 'emandate') => call<{ id?: string; mono_url?: string; url?: string; mandate_id?: string }>('POST', '/v2/payments/initiate', {
    amount: Math.round(input.amountLimitNaira * 100),
    type: 'recurring-debit',
    method: 'mandate',
    mandate_type: mandateType,
    debit_type: 'variable',
    description: input.description.slice(0, 100),
    reference: input.reference,
    redirect_url: input.redirectUrl,
    start_date: ymd(input.startDate),
    end_date: ymd(input.endDate),
    customer: {
      name: input.customer.name,
      email: input.customer.email,
      ...(input.customer.phone ? { phone: input.customer.phone } : {}),
      ...(input.customer.address ? { address: input.customer.address } : {}),
      ...(input.customer.bvn ? { identity: { type: 'bvn', number: input.customer.bvn } } : {}),
    },
    meta: { reference: input.reference },
  });
  let used = preferred;
  let data;
  try {
    data = await start(preferred);
  } catch (error) {
    if (preferred !== 'sweep' || !(error instanceof MonoDebitError) || error.status >= 500) throw error;
    logger.warn({ error: error.message, reference: input.reference }, 'Mono refused a sweep mandate: using a single-account mandate');
    used = 'emandate';
    data = await start('emandate');
  }
  const monoUrl = data.mono_url || data.url;
  if (!monoUrl) throw new MonoDebitError('Mono did not return an authorisation link.');
  return { monoUrl, mandateId: data.mandate_id ?? null, mandateType: used };
}

export const getMandate = (id: string) => call<MonoMandate>('GET', `/v3/payments/mandates/${encodeURIComponent(id)}`);

export const cancelMandate = (id: string) => call<unknown>('PATCH', `/v3/payments/mandates/${encodeURIComponent(id)}/cancel`);

export interface MonoDebitResult {
  status?: string; // successful | processing | failed
  reference_number?: string;
  amount?: number;
  message?: string;
}

/** Debit a ready mandate. amountNaira must be at least ₦200 (Mono's minimum). */
export function debitMandate(mandateId: string, amountNaira: number, reference: string, narration: string) {
  return call<MonoDebitResult>('POST', `/v3/payments/mandates/${encodeURIComponent(mandateId)}/debit`, {
    amount: Math.round(amountNaira * 100),
    reference,
    narration: narration.slice(0, 100),
  });
}

export const MONO_MIN_DEBIT = 200;

/** Our status for a mandate, from a Mono mandate object or webhook event. */
export function mandateStatusFrom(m: { status?: string; approved?: boolean; ready_to_debit?: boolean }, event?: string): string | null {
  if (event?.endsWith('.ready') || m.ready_to_debit) return 'ready';
  if (event?.endsWith('.rejected') || m.status === 'rejected') return 'rejected';
  if (event?.endsWith('.expired') || m.status === 'expired') return 'expired';
  if (event?.includes('action.cancel') || m.status === 'cancelled') return 'cancelled';
  if (event?.endsWith('.approved') || m.approved || m.status === 'approved') return 'approved';
  if (event?.endsWith('.created') || m.status === 'initiated') return 'initiated';
  return null;
}
