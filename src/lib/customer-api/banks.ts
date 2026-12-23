// Shared handler: used by /api/banks/route.ts (main app, Supabase session)
// and by the rider API (/api/rider/…, rider session) with the same rules.
import { NextRequest, NextResponse } from 'next/server';
import { type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { getSetting } from '@/lib/integration-settings';
import logger from '@/lib/logger';

const PAYSTACK = 'https://api.paystack.co';

type Bank = { name: string; code: string };
let cache: { at: number; banks: Bank[] } | null = null;

async function paystack<T>(path: string): Promise<T> {
  const key = await getSetting('PAYSTACK_SECRET_KEY');
  if (!key) throw Object.assign(new Error('Paystack is not configured'), { status: 503 });
  const res = await fetch(`${PAYSTACK}${path}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10_000) });
  const body = (await res.json().catch(() => ({}))) as { status?: boolean; message?: string; data?: T };
  if (!res.ok || !body.status) throw Object.assign(new Error(body.message || `Paystack HTTP ${res.status}`), { status: res.status });
  return body.data as T;
}

/**
 * GET /api/banks                                   → Nigerian banks (name, code), for the picker
 * GET /api/banks?accountNumber=0123456789&bankCode=058 → { accountName } from the bank itself
 *
 * The customer only picks the bank and types the 10-digit number; the name fills itself in.
 */
export const banksGet = (async (req: NextRequest, ctx: ApiContext) => {
  const url = new URL(req.url);
  const accountNumber = url.searchParams.get('accountNumber')?.replace(/\D/g, '') ?? '';
  const bankCode = url.searchParams.get('bankCode')?.trim() ?? '';
  const log = logger.child({ route: 'banks', userId: ctx.user.sub });

  try {
    if (!accountNumber) {
      if (!cache || Date.now() - cache.at > 24 * 3600_000) {
        const banks = await paystack<{ name: string; code: string; active?: boolean; is_deleted?: boolean }[]>('/bank?country=nigeria&perPage=200');
        cache = {
          at: Date.now(),
          banks: banks.filter((b) => b.active !== false && !b.is_deleted).map((b) => ({ name: b.name, code: b.code })).sort((a, b) => a.name.localeCompare(b.name)),
        };
      }
      return NextResponse.json({ success: true, data: cache.banks });
    }

    if (!/^\d{10}$/.test(accountNumber) || !/^[\w-]{2,10}$/.test(bankCode)) {
      return NextResponse.json({ error: 'Choose your bank and type the 10-digit account number.' }, { status: 400 });
    }
    const rl = await checkRateLimit(`bank-resolve:${ctx.user.sub}`, { maxRequests: 20, windowSeconds: 3600 });
    if (!rl.allowed) return rateLimitResponse(rl);

    const data = await paystack<{ account_name: string; account_number: string }>(
      `/bank/resolve?account_number=${accountNumber}&bank_code=${encodeURIComponent(bankCode)}`
    );
    return NextResponse.json({ success: true, data: { accountName: data.account_name, accountNumber: data.account_number } });
  } catch (e) {
    const error = e as Error & { status?: number };
    if (accountNumber && error.status && error.status < 500 && error.status !== 401) {
      return NextResponse.json({ error: "We couldn't find this account. Check the number and the bank." }, { status: 404 });
    }
    log.error({ error: error.message }, 'Bank lookup failed');
    return NextResponse.json({ error: 'We could not reach the bank just now. Please try again.' }, { status: 502 });
  }
});
