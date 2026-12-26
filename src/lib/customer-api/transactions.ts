// Shared handler: used by /api/user/transactions/route.ts (main app, Supabase session)
// and by the rider API (/api/rider/…, rider session) with the same rules.
import { NextRequest, NextResponse } from 'next/server';
import { type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { naira } from '@/lib/customer-notice';

export type TransactionKind = 'repayment' | 'savings' | 'topup' | 'late_fee' | 'withdrawal' | 'order' | 'refund' | 'other';

interface TransactionItem {
  id: string;
  kind: TransactionKind;
  title: string;
  subtitle: string | null;
  amount: number; // positive = money in, negative = money out
  status: 'success' | 'pending' | 'failed';
  date: string;
}

const MAX_ITEMS = 300;

/**
 * GET /api/user/transactions?from=YYYY-MM-DD&to=YYYY-MM-DD
 *
 * One list of everything that moved the customer's money, newest first:
 *  - card/transfer payments made through Paystack (repayments, orders, top-ups)
 *  - wallet movements from the ledger (daily savings, instalments taken from
 *    the wallet, withdrawals, refunds)
 * Wallet top-ups appear once: from the payment, not again from the ledger.
 */
export const transactionsGet = (async (req: NextRequest, ctx: ApiContext) => {
  const userId = ctx.user.sub;
  const url = new URL(req.url);
  const from = parseDay(url.searchParams.get('from'));
  const toDay = parseDay(url.searchParams.get('to'));
  const to = toDay ? new Date(toDay.getTime() + 86_400_000) : null;
  const createdAt = from || to ? { ...(from ? { gte: from } : {}), ...(to ? { lt: to } : {}) } : undefined;

  try {
    const [payments, ledger, repayments] = await Promise.all([
      prisma.paymentTransaction.findMany({
        where: { userId, status: { in: ['success', 'pending', 'failed', 'reversed'] }, ...(createdAt ? { createdAt } : {}) },
        orderBy: { createdAt: 'desc' },
        take: MAX_ITEMS,
        include: { loan: { select: { bike: { select: { name: true } } } }, order: { select: { bike: { select: { name: true } } } } },
      }),
      prisma.ledgerEntry.findMany({
        where: { account: `wallet_main:${userId}`, ...(createdAt ? { createdAt } : {}) },
        orderBy: { createdAt: 'desc' },
        take: MAX_ITEMS,
      }),
      prisma.repayment.findMany({
        where: { userId },
        select: { id: true, installmentNumber: true, loanRelation: { select: { _count: { select: { repayments: true } } } } },
      }),
    ]);

    const instalment = new Map(repayments.map((r) => [r.id, `${r.installmentNumber} of ${r.loanRelation._count.repayments}`]));
    const paymentIds = new Set(payments.map((p) => p.id));
    const items: TransactionItem[] = [];

    for (const p of payments) {
      const meta = (p.metadata ?? {}) as Record<string, unknown>;
      const status = p.status === 'success' ? 'success' : p.status === 'pending' ? 'pending' : 'failed';
      // Abandoned checkouts are noise; only show pending ones from the last hour.
      if (status === 'pending' && Date.now() - p.createdAt.getTime() > 3_600_000) continue;
      const amount = Number(p.amount);
      const bike = p.loan?.bike.name ?? p.order?.bike.name ?? null;

      if (meta.purpose === 'wallet_topup') {
        // Show what reached the wallet, with the charge spelled out (bank transfer: it came off
        // what arrived; card: it was paid on top), so the amount matches the balance.
        const fee = Math.max(0, Number(meta.fee) || 0);
        const toWallet = typeof meta.walletAmount === 'number' ? meta.walletAmount : Math.max(0, amount - fee);
        const via = meta.channel === 'bank_transfer' ? 'Bank transfer' : 'Card';
        const subtitle = fee > 0 && status === 'success'
          ? meta.channel === 'bank_transfer'
            ? `${via} · ${naira(amount)} sent, ${naira(fee)} charge`
            : `${via} · ${naira(amount)} paid, incl. ${naira(fee)} charge`
          : via;
        items.push({ id: p.id, kind: 'topup', title: 'Wallet top‑up', subtitle, amount: status === 'success' ? toWallet : amount - fee, status, date: p.createdAt.toISOString() });
      } else if (meta.purpose === 'savings_contribution') {
        const fee = Math.max(0, Number(meta.serviceCharge) || 0);
        items.push({ id: p.id, kind: 'savings', title: 'Savings', subtitle: `From your bank${fee > 0 ? ` · incl. ${naira(fee)} charge` : ''}`, amount: -amount, status, date: p.createdAt.toISOString() });
      } else if (p.repaymentId) {
        const n = instalment.get(p.repaymentId);
        items.push({ id: p.id, kind: 'repayment', title: 'Repayment', subtitle: [bike, n].filter(Boolean).join(' · ') || null, amount: -amount, status, date: p.createdAt.toISOString() });
      } else if (p.orderId) {
        items.push({ id: p.id, kind: 'order', title: 'Order payment', subtitle: bike, amount: -amount, status, date: p.createdAt.toISOString() });
      } else {
        items.push({ id: p.id, kind: 'other', title: 'Payment', subtitle: null, amount: -amount, status, date: p.createdAt.toISOString() });
      }
    }

    for (const e of ledger) {
      if (paymentIds.has(e.reference)) continue; // already listed as a payment
      const credit = Number(e.credit);
      const debit = Number(e.debit);
      const details = e.details ?? '';
      const amount = credit - debit; // wallet_main: credit = money in, debit = money out
      if (amount === 0) continue;

      let kind: TransactionKind = 'other';
      let title = details || (amount > 0 ? 'Money in' : 'Money out');
      let subtitle: string | null = null;
      const gift = /^from dandoev \(([^)]+)\)/i.exec(details);
      if (gift) { kind = /refund/i.test(gift[1]) ? 'refund' : 'topup'; title = 'From DandoEV'; subtitle = gift[1].charAt(0).toUpperCase() + gift[1].slice(1); }
      else if (/saving/i.test(details)) { kind = 'savings'; title = amount < 0 ? 'Daily savings' : 'Savings released'; subtitle = amount < 0 ? 'To savings vault' : 'From savings vault'; }
      else if (/instal|repayment|bnpl/i.test(details)) { kind = 'repayment'; title = 'Repayment'; subtitle = instalment.get(e.reference) ?? 'From wallet'; }
      else if (/late fee/i.test(details)) { kind = 'late_fee'; title = 'Late fee'; }
      else if (/withdraw/i.test(details)) { kind = 'withdrawal'; title = 'Withdrawal'; subtitle = 'To your bank'; }
      else if (/refund/i.test(details)) { kind = 'refund'; title = 'Refund'; }
      else if (/top-?up|overpayment/i.test(details)) { kind = 'topup'; title = /overpayment/i.test(details) ? 'Overpayment returned' : 'Wallet top‑up'; }

      items.push({ id: e.id, kind, title, subtitle, amount, status: 'success', date: e.createdAt.toISOString() });
    }

    items.sort((a, b) => b.date.localeCompare(a.date));
    const list = items.slice(0, MAX_ITEMS);

    const totals = list.reduce(
      (t, i) => (i.status === 'success' ? (i.amount > 0 ? { ...t, in: t.in + i.amount } : { ...t, out: t.out - i.amount }) : t),
      { in: 0, out: 0 }
    );

    return NextResponse.json({ success: true, data: { items: list, totals } });
  } catch (e) {
    const error = e as Error;
    logger.error({ error: error.message, userId }, 'Transactions fetch failed');
    return NextResponse.json({ error: 'Could not load transactions' }, { status: 500 });
  }
});

function parseDay(v: string | null): Date | null {
  if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const d = new Date(`${v}T00:00:00.000Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}
