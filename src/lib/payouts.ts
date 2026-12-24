// ============================================================
// Paying wallet money out to a bank account with Paystack Transfers.
// Used by the rider's own "Withdraw" and by the wallet refund when a super
// admin closes an account.
//
// The wallet is debited first (only if the money is there, so two clicks can't pay
// twice), then Paystack is asked to send it. If Paystack refuses, the debit is put
// back straight away. If a transfer fails later (transfer.failed / transfer.reversed
// webhook), the money goes back into the wallet.
// Paystack Transfers must be enabled on the business, with OTP for transfers off.
// ============================================================
import crypto from 'crypto';
import prisma from './prisma';
import logger from './logger';
import { getSetting } from './integration-settings';
import { postLedgerEntries } from './ledger';
import { ensureWallet } from './wallet';
import { FROZEN_WALLET_MESSAGE } from './plan-reserve';
import { enqueueNotification } from './queue';
import { naira } from './customer-notice';
import { alertPayoutUnfunded, checkPayoutBalanceSoon, isUnfundedError } from './paystack-balance';
import type { TxClient } from './prisma-types';

const PAYSTACK = 'https://api.paystack.co';
export const MIN_WITHDRAWAL = 100;

export class PayoutError extends Error {
  constructor(message: string, public readonly status = 400) { super(message); }
}

async function paystack<T>(path: string, init?: RequestInit): Promise<T> {
  const key = await getSetting('PAYSTACK_SECRET_KEY');
  if (!key) throw new PayoutError('Paystack is not set up. Add the secret key in Integrations.', 503);
  const res = await fetch(`${PAYSTACK}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', ...(init?.headers || {}) },
    signal: AbortSignal.timeout(20_000),
  });
  const body = (await res.json().catch(() => ({}))) as { status?: boolean; message?: string; data?: T };
  if (!res.ok || !body.status) throw Object.assign(new PayoutError(body.message || `Paystack HTTP ${res.status}`, res.status >= 500 ? 502 : 400), { paystack: true });
  return body.data as T;
}

// ---- Banks ----
type Bank = { name: string; code: string };
let bankCache: { at: number; banks: Bank[] } | null = null;
export async function listBanks(): Promise<Bank[]> {
  if (!bankCache || Date.now() - bankCache.at > 24 * 3600_000) {
    const banks = await paystack<{ name: string; code: string; active?: boolean; is_deleted?: boolean }[]>('/bank?country=nigeria&perPage=200');
    bankCache = { at: Date.now(), banks: banks.filter((b) => b.active !== false && !b.is_deleted).map((b) => ({ name: b.name, code: b.code })) };
  }
  return bankCache.banks;
}

const norm = (s: string) => s.toLowerCase().replace(/\b(plc|limited|ltd|bank|of|nigeria|microfinance|mfb)\b/g, '').replace(/[^a-z0-9]/g, '');
/** The Paystack bank code for a saved bank name ("GTBank", "Guaranty Trust Bank" …). */
export async function bankCodeForName(name: string | null | undefined): Promise<string | null> {
  if (!name) return null;
  const banks = await listBanks();
  const n = norm(name);
  if (!n) return null;
  return (banks.find((b) => norm(b.name) === n) ?? banks.find((b) => norm(b.name).includes(n) || n.includes(norm(b.name))))?.code ?? null;
}

export async function resolveAccount(accountNumber: string, bankCode: string): Promise<string> {
  try {
    const d = await paystack<{ account_name: string }>(`/bank/resolve?account_number=${accountNumber}&bank_code=${encodeURIComponent(bankCode)}`);
    return d.account_name;
  } catch {
    throw new PayoutError("We couldn't find this account. Check the number and the bank.");
  }
}

/** The account must be in the customer's own name: at least two of their names appear in it. */
export function nameMatches(accountName: string, ...names: (string | null | undefined)[]) {
  const have = new Set(accountName.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 1));
  const want = [...new Set(names.flatMap((n) => (n ?? '').toLowerCase().split(/[^a-z]+/)).filter((w) => w.length > 1))];
  const hits = want.filter((w) => have.has(w)).length;
  return hits >= Math.min(2, want.length) && hits > 0;
}

export type PayoutBank = { code: string; name: string; accountNumber: string; accountName: string };
/** withdrawal: the customer's own; admin_payout: staff sent wallet money to the customer's bank. */
export type PayoutPurpose = 'withdrawal' | 'account_closure_refund' | 'admin_payout';

/** Move wallet money back in (a refused or failed transfer), with the transaction charge taken for it. */
async function creditBack(tx: TxClient, userId: string, amount: number, reference: string, fee = 0) {
  const wallet = await ensureWallet(tx, userId);
  await tx.wallet.update({ where: { id: wallet.id }, data: { mainBalance: { increment: amount + fee } } });
  await postLedgerEntries(tx, [
    { account: `platform_cash:paystack`, debit: amount, credit: 0, reference, details: 'Withdrawal reversed' },
    ...(fee > 0 ? [{ account: 'revenue:transaction_fees', debit: fee, credit: 0, reference, details: 'Transaction charge refunded' }] : []),
    { account: `wallet_main:${userId}`, debit: 0, credit: amount + fee, reference, details: 'Withdrawal reversed' },
  ], crypto.randomUUID());
}

/**
 * Send `amount` from the customer's main wallet to their bank. Returns once Paystack
 * has accepted the transfer ('success' or 'pending'); throws PayoutError otherwise,
 * with the wallet left as it was.
 */
export async function payoutFromWallet(opts: { userId: string; amount: number; bank: PayoutBank; purpose: PayoutPurpose; reason: string; actorId?: string; fee?: number }) {
  const amount = Math.round(opts.amount * 100) / 100;
  /** Transaction charge the customer pays on top (withdrawals): taken from the wallet with the amount. */
  const fee = Math.max(0, Math.round((opts.fee ?? 0) * 100) / 100);
  if (!(amount > 0)) throw new PayoutError('Enter an amount.');
  const reference = `dev-${opts.purpose === 'withdrawal' ? 'wd' : opts.purpose === 'admin_payout' ? 'ap' : 'rf'}-${crypto.randomUUID()}`;
  const last4 = opts.bank.accountNumber.slice(-4);
  const details = opts.purpose === 'withdrawal' ? `Withdrawal to ${opts.bank.name} ••${last4}`
    : opts.purpose === 'admin_payout' ? `Paid out by DandoEV to ${opts.bank.name} ••${last4}`
    : `Refund withdrawal to ${opts.bank.name} ••${last4} (account closed)`;

  // 1. Take it off the wallet, only if it's there.
  const txn = await prisma.$transaction(async (tx) => {
    // A frozen (suspended) customer can't withdraw. Staff payouts and closure refunds still go out.
    if (opts.purpose === 'withdrawal') {
      const user = await tx.user.findUnique({ where: { id: opts.userId }, select: { customerStatus: true } });
      if (user?.customerStatus === 'suspended') throw new PayoutError(FROZEN_WALLET_MESSAGE, 403);
    }
    const wallet = await ensureWallet(tx, opts.userId);
    const taken = await tx.wallet.updateMany({ where: { id: wallet.id, mainBalance: { gte: amount + fee } }, data: { mainBalance: { decrement: amount + fee } } });
    if (taken.count === 0) throw new PayoutError('There is not enough money in the wallet for this.');
    await postLedgerEntries(tx, [
      { account: `wallet_main:${opts.userId}`, debit: amount + fee, credit: 0, reference, details },
      { account: `platform_cash:paystack`, debit: 0, credit: amount, reference, details },
      ...(fee > 0 ? [{ account: 'revenue:transaction_fees', debit: 0, credit: fee, reference, details: `Transaction charge: ${details}` }] : []),
    ], crypto.randomUUID());
    return tx.paymentTransaction.create({
      data: {
        userId: opts.userId, provider: 'paystack', providerRef: reference, amount, status: 'pending', idempotencyKey: reference,
        metadata: { purpose: opts.purpose, kind: 'payout', bankName: opts.bank.name, accountLast4: last4, accountName: opts.bank.accountName, actorId: opts.actorId ?? null, fee },
      },
    });
  });

  // 2. Ask Paystack to send it.
  try {
    const recipient = await paystack<{ recipient_code: string }>('/transferrecipient', {
      method: 'POST',
      body: JSON.stringify({ type: 'nuban', name: opts.bank.accountName, account_number: opts.bank.accountNumber, bank_code: opts.bank.code, currency: 'NGN' }),
    });
    const transfer = await paystack<{ status: string; transfer_code: string }>('/transfer', {
      method: 'POST',
      body: JSON.stringify({ source: 'balance', amount: Math.round(amount * 100), recipient: recipient.recipient_code, reference, reason: opts.reason.slice(0, 100) }),
    });
    if (transfer.status === 'otp') throw new PayoutError('Paystack is asking for an OTP on transfers. Turn off "OTP for transfers" in Paystack → Settings → Preferences, then try again.', 503);
    if (!['success', 'pending', 'received', 'processing'].includes(transfer.status)) throw new PayoutError(`Paystack did not send it (${transfer.status}).`, 502);
    await prisma.paymentTransaction.update({
      where: { id: txn.id },
      data: { status: transfer.status === 'success' ? 'success' : 'pending', metadata: { ...(txn.metadata as object), transferCode: transfer.transfer_code } },
    });
    logger.info({ userId: opts.userId, reference, amount, purpose: opts.purpose, status: transfer.status }, 'Payout sent to Paystack');
    checkPayoutBalanceSoon();
    return { reference, amount, fee, status: transfer.status === 'success' ? 'success' as const : 'pending' as const, bank: `${opts.bank.name} ••${last4}` };
  } catch (error) {
    const message = (error as Error).message.replace(/^Paystack error:\s*/, '');
    await prisma.$transaction(async (tx) => {
      await creditBack(tx, opts.userId, amount, reference, fee);
      await tx.paymentTransaction.update({ where: { id: txn.id }, data: { status: 'failed', metadata: { ...(txn.metadata as object), error: message.slice(0, 300) } } });
    });
    logger.warn({ userId: opts.userId, reference, error: message }, 'Payout refused; wallet restored');
    if (isUnfundedError(message)) {
      await alertPayoutUnfunded(amount, opts.purpose);
      // The customer did nothing wrong: say so, not Paystack's words about our balance.
      throw new PayoutError(opts.purpose === 'withdrawal'
        ? `Withdrawals are paused on our side for a short while. Your ${naira(amount)} is still in your wallet: please try again later. We've been told.`
        : `DandoEV's Paystack balance is too low to send ${naira(amount)}. The money is back in the wallet. Top up Paystack (Admin → Money), then try again.`, 503);
    }
    throw error instanceof PayoutError && !(error as { paystack?: boolean }).paystack ? error : new PayoutError(`Paystack did not accept the transfer: ${message}`, 502);
  }
}

/** transfer.success / transfer.failed / transfer.reversed from Paystack. Returns false if it isn't one of ours. */
export async function handleTransferEvent(event: string, data: { reference?: string; amount?: number; reason?: string }) {
  if (!data?.reference) return false;
  const txn = await prisma.paymentTransaction.findFirst({ where: { providerRef: data.reference, provider: 'paystack' } });
  const meta = (txn?.metadata ?? {}) as Record<string, unknown>;
  if (!txn || meta.kind !== 'payout') return false;
  if (txn.status === 'failed' || txn.status === 'reversed') return true; // already put back

  if (event === 'transfer.success') {
    if (txn.status !== 'success') await prisma.paymentTransaction.update({ where: { id: txn.id }, data: { status: 'success', reconciledAt: new Date() } });
    return true;
  }

  const amount = Number(txn.amount);
  const done = await prisma.$transaction(async (tx) => {
    const claimed = await tx.paymentTransaction.updateMany({
      where: { id: txn.id, status: { in: ['pending', 'success', 'initiated'] } },
      data: { status: event === 'transfer.reversed' ? 'reversed' : 'failed', reconciledAt: new Date() },
    });
    if (claimed.count === 0) return false;
    await creditBack(tx, txn.userId, amount, data.reference!, Number(meta.fee) || 0);
    await tx.auditLog.create({
      data: {
        userId: (meta.actorId as string) ?? txn.userId, action: 'payout_failed', resource: 'payment_transaction', resourceId: txn.id,
        details: `${naira(amount)} to ${meta.bankName} ••${meta.accountLast4} ${event === 'transfer.reversed' ? 'was reversed' : 'failed'}; put back in the wallet.${meta.purpose === 'account_closure_refund' ? ' The account is closed: pay this refund by hand.' : ''}`,
      },
    });
    return true;
  });
  if (done && (meta.purpose === 'withdrawal' || meta.purpose === 'admin_payout')) {
    await enqueueNotification({
      userId: txn.userId, type: 'payment_failed', title: meta.purpose === 'admin_payout' ? 'Payment to your bank not completed' : 'Withdrawal not completed',
      message: `${meta.purpose === 'admin_payout' ? 'Our payment' : 'Your withdrawal'} of ${naira(amount)} to ${meta.bankName} ••${meta.accountLast4} did not go through, so the money is back in your wallet.`,
      channels: ['push', 'email'],
    }).catch(() => null);
  }
  logger.warn({ reference: data.reference, event }, 'Payout failed; wallet restored');
  return true;
}
