// ============================================================
// DandoEV's Paystack balance: the money customer withdrawals and refunds to banks are
// paid from. Money customers pay in is settled to the company's bank, so this balance only
// has what the company tops up. Paystack lets us read it but not top it up: that is done
// in the Paystack dashboard or by a bank transfer to the business's Paystack account number.
// ============================================================
import { z } from 'zod';
import prisma from './prisma';
import logger from './logger';
import { getSetting } from './integration-settings';
import { naira } from './customer-notice';

const SETUP_KEY = 'paystack_payout_setup';
const ALERT_KEY = 'paystack_payout_alerted';
/** Alert again about an empty balance at most this often. */
const ALERT_EVERY_MS = 2 * 60 * 60_000;
const FINANCE = ['super_admin', 'finance_admin'] as const;

export const payoutSetupSchema = z.object({
  /** The business's Paystack account number (Titan Trust / Paystack MFB): a transfer to it tops up the balance. */
  bankName: z.string().trim().max(80).optional().default(''),
  accountNumber: z.string().trim().regex(/^\d{10}$/, 'An account number has 10 digits').or(z.literal('')).optional().default(''),
  accountName: z.string().trim().max(120).optional().default(''),
  /** Warn when the balance falls below this (naira). */
  lowAt: z.coerce.number().min(0).max(100_000_000).optional().default(20_000),
});
export type PayoutSetup = z.infer<typeof payoutSetupSchema>;

/** Paystack's own words when the balance can't cover a transfer. */
export function isUnfundedError(message: string): boolean {
  return /balance is not enough|insufficient (fund|balance)|not enough balance/i.test(message);
}

export async function getPayoutSetup(): Promise<PayoutSetup> {
  const row = await prisma.systemConfig.findUnique({ where: { key: SETUP_KEY } }).catch(() => null);
  try { return payoutSetupSchema.parse(row ? JSON.parse(row.value) : {}); } catch { return payoutSetupSchema.parse({}); }
}

export async function savePayoutSetup(setup: PayoutSetup) {
  const value = JSON.stringify(payoutSetupSchema.parse(setup));
  await prisma.systemConfig.upsert({ where: { key: SETUP_KEY }, create: { key: SETUP_KEY, value }, update: { value } });
}

/** The naira in the Paystack balance, or why it couldn't be read. */
export async function paystackBalance(): Promise<{ amount: number } | { error: string }> {
  const key = await getSetting('PAYSTACK_SECRET_KEY');
  if (!key) return { error: 'PAYSTACK_SECRET_KEY is not set' };
  try {
    const res = await fetch('https://api.paystack.co/balance', { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10_000) });
    const body = (await res.json().catch(() => ({}))) as { status?: boolean; message?: string; data?: { currency: string; balance: number }[] };
    if (!res.ok || !body.status) return { error: body.message || `Paystack answered ${res.status}` };
    const ngn = (body.data ?? []).find((b) => b.currency === 'NGN');
    return { amount: (ngn?.balance ?? 0) / 100 };
  } catch (e) {
    return { error: (e as Error).name === 'TimeoutError' ? 'Paystack did not answer in 10 seconds' : (e as Error).message };
  }
}

/** Everything the Admin → Money card shows. */
export async function payoutStatus() {
  const since = new Date(Date.now() - 7 * 86_400_000);
  const [balance, setup, wallets, pending, failed] = await Promise.all([
    paystackBalance(),
    getPayoutSetup(),
    prisma.wallet.aggregate({ _sum: { mainBalance: true } }),
    prisma.paymentTransaction.aggregate({
      where: { provider: 'paystack', status: 'pending', metadata: { path: ['kind'], equals: 'payout' } },
      _sum: { amount: true }, _count: true,
    }),
    prisma.paymentTransaction.findMany({
      where: { provider: 'paystack', status: 'failed', createdAt: { gte: since }, metadata: { path: ['kind'], equals: 'payout' } },
      select: { amount: true, metadata: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
    }),
  ]);
  const unfunded = failed.filter((f) => isUnfundedError(String((f.metadata as Record<string, unknown>)?.error ?? '')));
  const amount = 'error' in balance ? null : balance.amount;
  return {
    balance: amount,
    balanceError: 'error' in balance ? balance.error : null,
    level: amount === null ? 'unknown' : amount <= 0 ? 'empty' : amount < setup.lowAt ? 'low' : 'ok',
    setup,
    inWallets: Number(wallets._sum.mainBalance ?? 0),
    pendingOut: Number(pending._sum.amount ?? 0),
    pendingCount: pending._count,
    failedForBalance: { count: unfunded.length, amount: unfunded.reduce((s, f) => s + Number(f.amount), 0), last: unfunded[0]?.createdAt.toISOString() ?? null },
    checkedAt: new Date().toISOString(),
  };
}

/** Push + email to the super and finance admins. Opens the given admin tab (default Money). */
export async function alertFinance(type: string, title: string, message: string, tab = 'money') {
  const { enqueueNotification } = await import('./queue');
  const staff = await prisma.user.findMany({ where: { role: { in: [...FINANCE] }, customerStatus: { not: 'suspended' } }, select: { id: true } });
  await Promise.all(staff.map((s) =>
    enqueueNotification({ userId: s.id, type, title, message, channels: ['push', 'email'], payload: { tab } })
      .catch((error) => logger.warn({ error: error.message, staffId: s.id }, 'Could not send a Paystack balance alert'))
  ));
}

/**
 * A withdrawal or refund just failed because the Paystack balance couldn't cover it: tell the
 * super and finance admins (at most every 2 hours). Never throws.
 */
export async function alertPayoutUnfunded(amount: number, purpose: string): Promise<void> {
  try {
    const row = await prisma.systemConfig.findUnique({ where: { key: ALERT_KEY } });
    if (row && Date.now() - new Date(row.value).getTime() < ALERT_EVERY_MS) return;
    const now = new Date().toISOString();
    await prisma.systemConfig.upsert({ where: { key: ALERT_KEY }, create: { key: ALERT_KEY, value: now }, update: { value: now } });
    const b = await paystackBalance();
    const what = purpose === 'withdrawal' ? 'A customer withdrawal' : purpose === 'admin_payout' ? 'A payout to a customer' : 'A refund to a customer';
    await alertFinance(
      'paystack_balance_empty',
      'Withdrawals are failing: top up Paystack',
      `${what} of ${naira(amount)} failed because DandoEV's Paystack balance is too low${'error' in b ? '' : ` (${naira(b.amount)} left)`}. The money went back to the customer's wallet. Top up the Paystack balance (Admin → Money shows how), then ask the customer to try again.`,
    );
  } catch (e) {
    logger.warn({ error: (e as Error).message }, 'Could not alert about the Paystack balance');
  }
}

let checkedAt = 0;

/** After a payout goes out: at most hourly, warn once a day when the balance is below the warning level. */
export function checkPayoutBalanceSoon(): void {
  if (Date.now() - checkedAt < 60 * 60_000) return;
  checkedAt = Date.now();
  (async () => {
    const [b, setup] = await Promise.all([paystackBalance(), getPayoutSetup()]);
    if ('error' in b || b.amount >= setup.lowAt) return;
    const key = 'paystack_low_alerted';
    const row = await prisma.systemConfig.findUnique({ where: { key } });
    if (row && Date.now() - new Date(row.value).getTime() < 24 * 60 * 60_000) return;
    const now = new Date().toISOString();
    await prisma.systemConfig.upsert({ where: { key }, create: { key, value: now }, update: { value: now } });
    await alertFinance(
      'paystack_balance_low',
      'Paystack balance is running low',
      `DandoEV's Paystack balance is ${naira(b.amount)}, below your warning level of ${naira(setup.lowAt)}. Customer withdrawals and refunds are paid from it: top it up soon (Admin → Money).`,
    );
  })().catch((e) => logger.warn({ error: (e as Error).message }, 'Paystack balance check failed'));
}
