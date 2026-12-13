// ============================================================
// Money DandoEV gives customers: a bonus, a refund, compensation after a complaint, or a
// goodwill top-up. It goes into the customer's main wallet (they can pay with it or withdraw
// it) and is always marked as coming from DandoEV, so it can be told apart from money the
// customer paid in:
//   ledger: debit  expense:customer_credits:<kind>   credit  wallet_main:<userId>
//   reference credit-<batchId>-<userId>, details "From DandoEV (<kind>): <reason>"
//
// One customer or a group (everyone, riders with a running plan, verified customers), now or
// on a date. A dated one waits in the list (it can be cancelled) and is sent by the daily run.
// Batches are kept in system_configs (no extra table). Each customer is paid at most once per
// batch (the ledger reference is checked), so a retry never pays twice.
//
// Locked savings are never touched here: they belong to the customer and are released by
// releaseDueSavings() once their plan is over.
// ============================================================
import crypto from 'crypto';
import prisma from './prisma';
import logger from './logger';
import { ensureWallet, holdAsBonus, unlockSavings } from './wallet';
import { postLedgerEntries } from './ledger';
import { enqueueNotification } from './queue';
import { naira } from './customer-notice';

export const CREDIT_KINDS = {
  bonus: 'Bonus',
  refund: 'Refund',
  compensation: 'Compensation (complaint)',
  top_up: 'Goodwill top-up',
} as const;
export type CreditKind = keyof typeof CREDIT_KINDS;
/** Kinds that can only be spent on payments, never withdrawn. */
export const PAYMENTS_ONLY: CreditKind[] = ['bonus', 'top_up'];

export const CREDIT_GROUPS = {
  all: 'All customers',
  running_plan: 'Customers with a running plan',
  verified: 'Verified customers (BVN checked)',
} as const;
export type CreditGroup = keyof typeof CREDIT_GROUPS;

export type CreditTarget = { type: 'user'; userId: string; name: string } | { type: 'group'; group: CreditGroup };

export interface CreditBatch {
  id: string;
  kind: CreditKind;
  amount: number; // per customer
  reason: string; // kept for staff
  message: string | null; // shown to the customer
  target: CreditTarget;
  /** YYYY-MM-DD (Lagos). Null = sent straight away. */
  sendOn: string | null;
  status: 'scheduled' | 'sending' | 'sent' | 'cancelled' | 'failed';
  createdBy: string;
  createdByName: string;
  createdAt: string;
  sentAt: string | null;
  paidCount: number;
  paidTotal: number;
  error: string | null;
}

const KEY = 'customer_credit_batches';
const KEEP = 300;
const NOT_DELETED = { NOT: { email: { endsWith: '@deleted.invalid' } } };
export const todayLagos = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });

async function readBatches(): Promise<CreditBatch[]> {
  const row = await prisma.systemConfig.findUnique({ where: { key: KEY } }).catch(() => null);
  if (!row?.value) return [];
  try { const v = JSON.parse(row.value); return Array.isArray(v) ? v : []; } catch { return []; }
}

async function writeBatches(list: CreditBatch[]) {
  const value = JSON.stringify(list.slice(0, KEEP));
  await prisma.systemConfig.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
}

async function updateBatch(id: string, patch: Partial<CreditBatch>) {
  const list = await readBatches();
  const i = list.findIndex((b) => b.id === id);
  if (i < 0) return null;
  list[i] = { ...list[i], ...patch };
  await writeBatches(list);
  return list[i];
}

export const listBatches = readBatches;

/** The customers a group covers (customers only; deleted accounts left out). */
export async function audience(group: CreditGroup): Promise<string[]> {
  const base = { role: 'customer' as const, ...NOT_DELETED };
  const where =
    group === 'running_plan' ? { ...base, loans: { some: { status: 'active' as const } } }
    : group === 'verified' ? { ...base, bvnVerified: true }
    : base;
  const rows = await prisma.user.findMany({ where, select: { id: true } });
  return rows.map((r) => r.id);
}

/** Pay one customer from a batch. False if they were already paid from it. */
async function payOne(batch: CreditBatch, userId: string): Promise<boolean> {
  const reference = `credit-${batch.id}-${userId}`;
  const details = `From DandoEV (${CREDIT_KINDS[batch.kind].toLowerCase()}): ${batch.reason}`.slice(0, 250);
  const paid = await prisma.$transaction(async (tx) => {
    const already = await tx.ledgerEntry.findFirst({ where: { reference, account: `wallet_main:${userId}` }, select: { id: true } });
    if (already) return false;
    const wallet = await ensureWallet(tx, userId);
    await tx.wallet.update({ where: { id: wallet.id }, data: { mainBalance: { increment: batch.amount } } });
    await postLedgerEntries(tx, [
      { account: `expense:customer_credits:${batch.kind}`, debit: batch.amount, credit: 0, reference, details },
      { account: `wallet_main:${userId}`, debit: 0, credit: batch.amount, reference, details },
    ]);
    // Bonuses and goodwill top-ups pay instalments but can't be withdrawn; refunds and compensation can.
    if (PAYMENTS_ONLY.includes(batch.kind)) await holdAsBonus(tx, userId, batch.amount, reference);
    return true;
  });
  if (paid) {
    await enqueueNotification({
      userId, type: 'payment_success', title: `${naira(batch.amount)} from DandoEV`,
      message: batch.message?.trim() || `We have added ${naira(batch.amount)} to your DandoEV wallet (${CREDIT_KINDS[batch.kind].toLowerCase()}).`,
      channels: ['push', 'email'],
    }).catch(() => null);
  }
  return paid;
}

/** Send a batch now (to its customer or group). Safe to run again: nobody is paid twice. */
export async function sendBatch(id: string): Promise<CreditBatch | null> {
  const list = await readBatches();
  const batch = list.find((b) => b.id === id);
  if (!batch || batch.status === 'cancelled' || batch.status === 'sent') return batch ?? null;
  await updateBatch(id, { status: 'sending' });
  const log = logger.child({ service: 'customer-credits', batchId: id });
  try {
    const users = batch.target.type === 'user' ? [batch.target.userId] : await audience(batch.target.group);
    let count = batch.paidCount;
    for (const userId of users) {
      try {
        if (await payOne(batch, userId)) count++;
      } catch (error) {
        log.error({ userId, error: (error as Error).message }, 'Credit to one customer failed');
      }
    }
    log.info({ paid: count, of: users.length }, 'Credit batch sent');
    return updateBatch(id, { status: 'sent', sentAt: new Date().toISOString(), paidCount: count, paidTotal: Math.round(count * batch.amount * 100) / 100, error: null });
  } catch (error) {
    log.error({ error: (error as Error).message }, 'Credit batch failed');
    return updateBatch(id, { status: 'failed', error: (error as Error).message.slice(0, 200) });
  }
}

export async function createBatch(input: {
  kind: CreditKind; amount: number; reason: string; message?: string | null; target: CreditTarget; sendOn?: string | null;
  createdBy: string; createdByName: string;
}): Promise<CreditBatch> {
  const later = !!input.sendOn && input.sendOn > todayLagos();
  const batch: CreditBatch = {
    id: crypto.randomUUID(),
    kind: input.kind,
    amount: Math.round(input.amount * 100) / 100,
    reason: input.reason.trim(),
    message: input.message?.trim() || null,
    target: input.target,
    sendOn: later ? input.sendOn! : null,
    status: 'scheduled',
    createdBy: input.createdBy,
    createdByName: input.createdByName,
    createdAt: new Date().toISOString(),
    sentAt: null,
    paidCount: 0,
    paidTotal: 0,
    error: null,
  };
  await writeBatches([batch, ...(await readBatches())]);
  if (!later) return (await sendBatch(batch.id)) ?? batch;
  return batch;
}

export async function cancelBatch(id: string) {
  const b = (await readBatches()).find((x) => x.id === id);
  if (!b) return null;
  if (b.status !== 'scheduled') throw new Error('Only a payment that is still waiting for its date can be cancelled.');
  return updateBatch(id, { status: 'cancelled' });
}

/** Daily run: send dated payments whose day has come. */
export async function runDueCredits(): Promise<number> {
  const today = todayLagos();
  const due = (await readBatches()).filter((b) => b.status === 'scheduled' && b.sendOn && b.sendOn <= today);
  for (const b of due) await sendBatch(b.id);
  return due.length;
}

/** What DandoEV has given one customer (for the admin wallet panel). */
export async function creditsFor(userId: string) {
  const rows = await prisma.ledgerEntry.findMany({
    where: { account: `wallet_main:${userId}`, reference: { startsWith: 'credit-' } },
    orderBy: { createdAt: 'desc' },
    select: { credit: true, details: true, createdAt: true, reference: true },
  });
  return {
    total: Math.round(rows.reduce((s, r) => s + Number(r.credit), 0) * 100) / 100,
    items: rows.map((r) => ({ amount: Number(r.credit), details: r.details, at: r.createdAt.toISOString() })),
  };
}

// ---- Locked savings ----

/**
 * Release locked savings once the customer's plan is over: no plan running, approved or in
 * default, and the last payment date of their finished plan has come. Staff can't move locked
 * savings; this (and closing an account) is the only way out.
 */
export async function releaseDueSavings(now: Date = new Date()): Promise<number> {
  const wallets = await prisma.wallet.findMany({
    where: { lockedSaving: { gt: 0 }, user: { ...NOT_DELETED, loans: { some: { status: 'completed' }, none: { status: { in: ['active', 'approved', 'defaulted'] } } } } },
    select: { userId: true, lockedSaving: true },
  });
  let released = 0;
  for (const w of wallets) {
    const last = await prisma.repayment.findFirst({
      where: { loanRelation: { userId: w.userId, status: 'completed' } },
      orderBy: { dueDate: 'desc' },
      select: { dueDate: true },
    });
    if (last && last.dueDate > now) continue; // the set date hasn't come yet
    const amount = Number(w.lockedSaving);
    try {
      await prisma.$transaction((tx) => unlockSavings(tx, w.userId, amount, `SAVINGS-RELEASE-${crypto.randomUUID()}`, 'Savings released: plan finished'));
      released++;
      await enqueueNotification({
        userId: w.userId, type: 'payment_success', title: 'Your savings are free to use',
        message: `Your plan is finished, so your savings of ${naira(amount)} are now in your wallet. You can use them or withdraw them.`,
        channels: ['push', 'email'],
      }).catch(() => null);
    } catch (error) {
      logger.error({ userId: w.userId, error: (error as Error).message }, 'Savings release failed');
    }
  }
  return released;
}
