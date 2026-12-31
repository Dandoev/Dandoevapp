// ============================================================
// Admin money views: where every naira came from and went.
//
//  - moneyOverview(): the dashboard's "Total revenue" broken down: each payment received,
//    who paid it (the sender Paystack reports for a bank transfer, or the card), the
//    Paystack fee, what it was for, payouts, and the expenses staff record.
//  - walletStatement(): one customer's wallet: balances and every movement in and out,
//    from the ledger, with the payer of each top-up.
//  - Expenses are kept in the ledger (account `expense:<category>`), so no table of their
//    own; deleting one posts a reversal with the same reference.
// ============================================================
import prisma from './prisma';
import logger from './logger';
import { postLedgerEntries } from './ledger';
import { verifyPaystackTransaction } from './paystack';
import { walletPosition } from './wallet-owed';
import { isMoneyIn } from './admin-figures';

export type Payer = { name: string | null; bank: string | null; account: string | null; narration: string | null; method: string };

export const PURPOSE_LABEL = {
  wallet_topup: 'Wallet top-up',
  instalment: 'BNPL instalment',
  order: 'Bike purchase (outright / order)',
  savings: 'Savings plan payment',
  other: 'Other payment',
} as const;
export type Purpose = keyof typeof PURPOSE_LABEL;

export { EXPENSE_CATEGORIES } from './expense-categories';

type Meta = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const last4 = (v: unknown) => { const s = str(v)?.replace(/\D/g, ''); return s ? `••${s.slice(-4)}` : null; };
const round2 = (n: number) => Math.round(n * 100) / 100;

/** What a charge says about who paid, and what Paystack kept. Stored on new payments at settlement. */
export function payerFromCharge(charge: { channel?: string; fees?: number | null; authorization?: Record<string, unknown> | null }) {
  const a = charge.authorization ?? {};
  const isTransfer = charge.channel === 'dedicated_nuban' || charge.channel === 'bank_transfer' || !!a.sender_name;
  return {
    payerName: str(isTransfer ? a.sender_name : a.account_name) ?? null,
    payerBank: str(isTransfer ? a.sender_bank : a.bank) ?? null,
    payerAccount: isTransfer ? last4(a.sender_bank_account_number) : (str(a.last4) ? `••${str(a.last4)}` : null),
    payerNarration: str(a.narration),
    payerMethod: isTransfer ? 'Bank transfer' : charge.channel === 'card' ? `Card${str(a.brand) ? ` (${str(a.brand)})` : ''}` : charge.channel === 'direct_debit' ? 'Direct debit (Paystack)' : str(charge.channel) ?? 'Paystack',
    paystackFee: typeof charge.fees === 'number' ? charge.fees / 100 : null,
  };
}

// Paystack lookups for payments settled before the payer was stored. Kept for the life of the server.
const lookupCache = new Map<string, ReturnType<typeof payerFromCharge> | null>();
async function lookupPaystack(reference: string) {
  if (lookupCache.has(reference)) return lookupCache.get(reference)!;
  try {
    const t = await verifyPaystackTransaction(reference) as unknown as { channel?: string; fees?: number; authorization?: Record<string, unknown> };
    const p = payerFromCharge(t);
    lookupCache.set(reference, p);
    return p;
  } catch (error) {
    logger.warn({ reference, error: (error as Error).message }, 'Paystack lookup for payer failed');
    lookupCache.set(reference, null);
    return null;
  }
}

/** Payer and fee for a payment: stored ones first, then Paystack (at most `budget` lookups). */
async function enrich<T extends { provider: string; providerRef: string | null; metadata: unknown }>(rows: T[], budget = 80) {
  const out: { payer: Payer; fee: number | null }[] = [];
  let left = budget;
  const pending: Promise<void>[] = [];
  for (const [i, r] of rows.entries()) {
    const m = (r.metadata ?? {}) as Meta;
    const stored = m.payerName !== undefined || m.paystackFee !== undefined;
    const base: Payer = {
      name: str(m.payerName), bank: str(m.payerBank), account: str(m.payerAccount), narration: str(m.payerNarration),
      method: str(m.payerMethod) ?? (m.channel === 'bank_transfer' ? 'Bank transfer' : m.channel === 'mono_direct_debit' ? 'Direct debit (Mono)' : r.provider === 'paystack' ? 'Paystack' : r.provider),
    };
    out[i] = { payer: base, fee: typeof m.paystackFee === 'number' ? m.paystackFee : null };
    if (!stored && r.provider === 'paystack' && r.providerRef && m.kind !== 'payout' && left-- > 0) {
      pending.push(lookupPaystack(r.providerRef).then((p) => {
        if (!p) return;
        out[i] = {
          payer: { name: p.payerName, bank: p.payerBank, account: p.payerAccount, narration: p.payerNarration, method: p.payerMethod },
          fee: p.paystackFee,
        };
      }));
    }
    if (pending.length >= 5) { await Promise.all(pending.splice(0)); }
  }
  await Promise.all(pending);
  return out;
}

function purposeOf(t: { repaymentId: string | null; orderId: string | null; metadata: unknown }): Purpose {
  const m = (t.metadata ?? {}) as Meta;
  if (m.purpose === 'wallet_topup') return 'wallet_topup';
  if (t.repaymentId || m.purpose === 'loan_repayment') return 'instalment';
  if (m.purpose === 'savings_contribution') return 'savings';
  if (t.orderId || (Array.isArray(m.orderIds) && m.orderIds.length)) return 'order';
  return 'other';
}

const range = (from?: string | null, to?: string | null) => {
  const r: { gte?: Date; lt?: Date } = {};
  if (from && /^\d{4}-\d{2}-\d{2}$/.test(from)) r.gte = new Date(`${from}T00:00:00+01:00`);
  if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) { const d = new Date(`${to}T00:00:00+01:00`); d.setDate(d.getDate() + 1); r.lt = d; }
  return Object.keys(r).length ? r : undefined;
};

const customerName = (u: { firstName: string | null; lastName: string | null; email: string | null }) =>
  `${`${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || 'Customer'}${u.email?.endsWith('@deleted.invalid') ? ' (deleted)' : ''}`;

// ---------------- Expenses ----------------

export type Expense = { reference: string; date: string; category: string; amount: number; description: string; paidTo: string | null; recordedBy: string | null; recordedAt: string };

type ExpenseDetails = { date: string; category: string; description: string; paidTo?: string | null; by?: string | null };

export async function recordExpense(input: { date: string; category: string; amount: number; description: string; paidTo?: string | null }, staff: { id: string; name: string }) {
  const reference = `expense-${crypto.randomUUID()}`;
  const details: ExpenseDetails = { date: input.date, category: input.category, description: input.description, paidTo: input.paidTo || null, by: staff.name };
  await prisma.$transaction(async (tx) => {
    await postLedgerEntries(tx, [
      { account: `expense:${input.category}`, debit: input.amount, credit: 0, reference, details: JSON.stringify(details) },
      { account: 'platform_cash:expenses_paid', debit: 0, credit: input.amount, reference, details: input.description },
    ]);
    await tx.auditLog.create({
      data: { userId: staff.id, action: 'expense_recorded', resource: 'ledger', resourceId: reference, details: `₦${input.amount.toLocaleString('en-NG')} · ${input.category} · ${input.description}` },
    });
  });
  return reference;
}

export async function deleteExpense(reference: string, staffId: string) {
  return prisma.$transaction(async (tx) => {
    const rows = await tx.ledgerEntry.findMany({ where: { reference, account: { startsWith: 'expense:' } } });
    const original = rows.find((r) => Number(r.debit) > 0);
    if (!original) return false;
    if (rows.some((r) => Number(r.credit) > 0)) return true; // already deleted
    const amount = Number(original.debit);
    await postLedgerEntries(tx, [
      { account: 'platform_cash:expenses_paid', debit: amount, credit: 0, reference, details: 'Expense deleted' },
      { account: original.account, debit: 0, credit: amount, reference, details: 'Expense deleted' },
    ]);
    await tx.auditLog.create({ data: { userId: staffId, action: 'expense_deleted', resource: 'ledger', resourceId: reference, details: `₦${amount.toLocaleString('en-NG')} · ${original.account.slice(8)}` } });
    return true;
  });
}

export async function listExpenses(from?: string | null, to?: string | null): Promise<Expense[]> {
  // Recorded expenses only (money given to customers has its own list: customer-credits).
  const rows = await prisma.ledgerEntry.findMany({ where: { account: { startsWith: 'expense:' }, reference: { startsWith: 'expense-' } }, orderBy: { createdAt: 'desc' } });
  const deleted = new Set(rows.filter((r) => Number(r.credit) > 0).map((r) => r.reference));
  const r = range(from, to);
  return rows
    .filter((e) => Number(e.debit) > 0 && !deleted.has(e.reference))
    .map((e) => {
      let d: Partial<ExpenseDetails> = {};
      try { d = JSON.parse(e.details ?? '{}'); } catch { /* old text */ }
      return {
        reference: e.reference, date: d.date ?? e.createdAt.toISOString().slice(0, 10), category: d.category ?? e.account.slice(8),
        amount: Number(e.debit), description: d.description ?? e.details ?? '', paidTo: d.paidTo ?? null, recordedBy: d.by ?? null, recordedAt: e.createdAt.toISOString(),
      };
    })
    .filter((e) => { const t = new Date(`${e.date}T12:00:00+01:00`); return (!r?.gte || t >= r.gte) && (!r?.lt || t < r.lt); })
    .sort((a, b) => b.date.localeCompare(a.date));
}

// ---------------- Overview ----------------

export async function moneyOverview(from?: string | null, to?: string | null) {
  const createdAt = range(from, to);
  const tx = await prisma.paymentTransaction.findMany({
    where: { status: { in: ['success', 'pending'] }, ...(createdAt ? { createdAt } : {}) },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true, amount: true, status: true, provider: true, providerRef: true, metadata: true, createdAt: true, repaymentId: true, orderId: true, loanId: true, userId: true,
      user: { select: { firstName: true, lastName: true, email: true, phone: true } },
    },
  });
  // Money in: successful payments that aren't payouts (or paid from a wallet, already counted when it was topped up). Money out: payouts that went (or are going) out.
  const isPayout = (t: { metadata: unknown }) => ((t.metadata ?? {}) as Meta).kind === 'payout';
  const received = tx.filter((t) => t.status === 'success' && isMoneyIn(t));
  const payouts = tx.filter((t) => isPayout(t));
  const extra = await enrich(received);

  const payments = received.map((t, i) => ({
    id: t.id, date: t.createdAt.toISOString(), customerId: t.userId, customer: customerName(t.user), phone: t.user.phone,
    purpose: purposeOf(t), purposeLabel: PURPOSE_LABEL[purposeOf(t)], amount: Number(t.amount),
    fee: extra[i].fee, payer: extra[i].payer, reference: t.providerRef ?? t.id,
  }));
  const payoutRows = payouts.map((t) => {
    const m = (t.metadata ?? {}) as Meta;
    return {
      id: t.id, date: t.createdAt.toISOString(), customerId: t.userId, customer: customerName(t.user), amount: Number(t.amount), status: t.status,
      what: m.purpose === 'account_closure_refund' ? 'Refund (account closed)' : m.purpose === 'admin_payout' ? 'Paid out by staff' : 'Withdrawal',
      to: [str(m.bankName), str(m.accountLast4) ? `••${str(m.accountLast4)}` : null, str(m.accountName)].filter(Boolean).join(' · '),
      reference: t.providerRef ?? t.id,
    };
  });

  const byPurpose = (Object.keys(PURPOSE_LABEL) as Purpose[]).map((p) => {
    const rows = payments.filter((x) => x.purpose === p);
    return { purpose: p, label: PURPOSE_LABEL[p], count: rows.length, amount: round2(rows.reduce((s, x) => s + x.amount, 0)) };
  }).filter((x) => x.count > 0);

  const expenses = await listExpenses(from, to);
  const expenseByCategory = Object.entries(expenses.reduce<Record<string, number>>((m, e) => ({ ...m, [e.category]: (m[e.category] ?? 0) + e.amount }), {}))
    .map(([category, amount]) => ({ category, amount: round2(amount) })).sort((a, b) => b.amount - a.amount);

  // Customer money held in wallets right now (not for a period: a balance is "now").
  const wallets = await prisma.wallet.findMany({
    where: { OR: [{ mainBalance: { not: 0 } }, { lockedSaving: { not: 0 } }] },
    select: { userId: true, mainBalance: true, lockedSaving: true, user: { select: { firstName: true, lastName: true, email: true, phone: true } } },
    orderBy: { mainBalance: 'desc' },
  });
  // Customers' own savings plans keep their money apart from the wallet.
  const savingsPlans = await prisma.savingsGoal.aggregate({ where: { status: { in: ['active', 'stopped'] } }, _sum: { savedAmount: true } });
  // Paid from wallets towards instalments (in the period).
  const fromWallets = await prisma.ledgerEntry.aggregate({ where: { account: 'platform_revenue:loan_repayment', ...(createdAt ? { createdAt } : {}) }, _sum: { credit: true } });

  const totalReceived = round2(payments.reduce((s, x) => s + x.amount, 0));
  const fees = round2(payments.reduce((s, x) => s + (x.fee ?? 0), 0));
  const feesUnknown = payments.filter((x) => x.fee === null && x.payer.method !== 'Direct debit (Mono)').length;
  const paidOut = round2(payoutRows.filter((p) => p.status === 'success').reduce((s, x) => s + x.amount, 0));
  const pendingOut = round2(payoutRows.filter((p) => p.status === 'pending').reduce((s, x) => s + x.amount, 0));
  const totalExpenses = round2(expenses.reduce((s, e) => s + e.amount, 0));
  // Money DandoEv gave customers (bonuses, refunds…) into their wallets, in the period.
  const given = await prisma.ledgerEntry.aggregate({ where: { account: { startsWith: 'expense:customer_credits:' }, ...(createdAt ? { createdAt } : {}) }, _sum: { debit: true } });
  const walletMain = round2(wallets.reduce((s, w) => s + Number(w.mainBalance), 0));
  const walletLocked = round2(wallets.reduce((s, w) => s + Number(w.lockedSaving), 0));

  return {
    period: { from: from || null, to: to || null },
    totals: {
      received: totalReceived, paystackFees: fees, feesUnknown, paidOut, pendingOut, expenses: totalExpenses,
      net: round2(totalReceived - fees - paidOut - totalExpenses),
      givenToCustomers: round2(Number(given._sum.debit ?? 0)),
      walletMain, walletLocked, savingsPlans: round2(Number(savingsPlans._sum.savedAmount ?? 0)), paidFromWallets: round2(Number(fromWallets._sum.credit ?? 0)),
      bikeMoney: round2(byPurpose.filter((p) => p.purpose === 'instalment' || p.purpose === 'order').reduce((s, p) => s + p.amount, 0)),
    },
    byPurpose,
    payments,
    payouts: payoutRows,
    expenses,
    expenseByCategory,
    wallets: wallets.map((w) => ({ userId: w.userId, customer: customerName(w.user), phone: w.user.phone, main: Number(w.mainBalance), locked: Number(w.lockedSaving) })),
  };
}

// ---------------- One customer's wallet ----------------

const WALLET_LABEL: [RegExp, string][] = [
  [/from dandoev/i, 'From DandoEv'], [/top-up/i, 'Top-up'], [/paid out by dandoev/i, 'Paid out by staff'], [/withdrawal reversed/i, 'Withdrawal returned'], [/withdrawal|refund/i, 'Withdrawal'],
  [/instal|repayment/i, 'Instalment paid'], [/overpayment/i, 'Overpayment returned'], [/order|refunded|cancelled/i, 'Order money returned'],
  [/saving/i, 'Savings'],
];

export async function walletStatement(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, firstName: true, lastName: true, email: true, phone: true, wallet: { select: { mainBalance: true, lockedSaving: true } } },
  });
  if (!user) return null;
  const rows = await prisma.ledgerEntry.findMany({
    where: { account: { in: [`wallet_main:${userId}`, `wallet_locked:${userId}`] } },
    orderBy: { createdAt: 'asc' },
  });
  // The payment behind each entry (top-ups reference the payment's id; payouts its Paystack reference).
  const refs = [...new Set(rows.map((r) => r.reference))];
  const payments = await prisma.paymentTransaction.findMany({
    where: { OR: [{ id: { in: refs } }, { providerRef: { in: refs } }] },
    select: { id: true, provider: true, providerRef: true, metadata: true, status: true, createdAt: true },
  });
  const extra = await enrich(payments, 40);
  const byRef = new Map<string, { payer: Payer; fee: number | null; status: string; paystackRef: string | null }>();
  payments.forEach((p, i) => {
    const v = { ...extra[i], status: p.status, paystackRef: p.providerRef };
    byRef.set(p.id, v);
    if (p.providerRef) byRef.set(p.providerRef, v);
  });

  let main = 0;
  let locked = 0;
  const entries = rows.map((r) => {
    const isLocked = r.account.startsWith('wallet_locked:');
    const amountIn = Number(r.credit);
    const amountOut = Number(r.debit);
    if (isLocked) locked = round2(locked + amountIn - amountOut); else main = round2(main + amountIn - amountOut);
    const p = byRef.get(r.reference);
    const label = WALLET_LABEL.find(([re]) => re.test(r.details ?? ''))?.[1] ?? (amountIn > 0 ? 'Money in' : 'Money out');
    return {
      id: r.id, date: r.createdAt.toISOString(), pot: isLocked ? 'Savings (locked)' : 'Main wallet', type: label, details: r.details ?? '',
      moneyIn: amountIn, moneyOut: amountOut, balanceAfter: isLocked ? locked : main,
      payer: amountIn > 0 && p ? p.payer : null, fee: amountIn > 0 && p ? p.fee : null, reference: p?.paystackRef ?? r.reference,
    };
  }).reverse();

  const moneyIn = round2(entries.filter((e) => e.pot === 'Main wallet').reduce((s, e) => s + e.moneyIn, 0));
  const moneyOut = round2(entries.filter((e) => e.pot === 'Main wallet').reduce((s, e) => s + e.moneyOut, 0));
  const walletMain = Number(user.wallet?.mainBalance ?? 0);
  const position = await walletPosition(prisma, userId);
  return {
    customer: { id: user.id, name: customerName(user), phone: user.phone, email: user.email?.endsWith('@deleted.invalid') ? null : user.email },
    // `shown`: what the customer sees, the wallet less what they owe now (can be a minus).
    balances: { shown: position.balance, owed: position.owed, main: walletMain, locked: Number(user.wallet?.lockedSaving ?? 0) },
    totals: { moneyIn, moneyOut, topUps: entries.filter((e) => e.type === 'Top-up').length },
    // The balance kept on the wallet should equal what the entries add up to.
    matches: Math.abs(main - walletMain) < 0.01,
    entries,
  };
}
