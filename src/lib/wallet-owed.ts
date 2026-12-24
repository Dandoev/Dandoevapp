// ============================================================
// What a customer owes now, and the wallet balance they see: money in the wallet − what they owe.
//   ₦500 in the wallet, ₦2,000 due and the bank couldn't pay  →  −₦1,500.
// wallets.mainBalance itself only ever holds real money and never goes below zero, so a debt is
// never counted twice (once on the payment and again in the wallet). The minus is worked out here.
//
// Owed now:
//   - plan payments due that were tried and not (fully) paid, late fees included. One whose bank
//     debit is still being processed isn't counted: the bank may be about to pay it.
//   - savings of a running savings plan that neither the wallet nor the bank could pay
//     (contributions with status "owed", lib/savings-owed.ts).
// ============================================================
import { ensureWallet } from './wallet';
import { PAYSTACK_DEBIT_PREFIX } from './paystack-direct-debit';
import type { TxClient } from './prisma-types';

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Plan payments due, tried and unpaid (late fees included), less any the bank is still paying. */
export async function repaymentsOwed(db: TxClient, userId: string, now = new Date()): Promise<number> {
  const rows = await db.repayment.findMany({
    where: {
      userId, status: { in: ['failed', 'partial', 'overdue'] }, dueDate: { lte: now },
      loanRelation: { disbursedAt: { not: null }, status: { in: ['active', 'defaulted'] } },
    },
    select: { id: true, amount: true, amountPaid: true, lateFee: true },
  });
  if (!rows.length) return 0;
  const waiting = await db.paymentTransaction.findMany({
    where: {
      repaymentId: { in: rows.map((r) => r.id) }, status: 'pending', createdAt: { gte: new Date(now.getTime() - 3 * 86_400_000) },
      OR: [{ provider: 'mono' }, { provider: 'paystack', providerRef: { startsWith: PAYSTACK_DEBIT_PREFIX } }],
    },
    select: { repaymentId: true },
  });
  const atBank = new Set(waiting.map((w) => w.repaymentId));
  return r2(rows.filter((r) => !atBank.has(r.id)).reduce((t, r) => t + Math.max(0, Number(r.amount) + Number(r.lateFee) - Number(r.amountPaid)), 0));
}

/** Savings of a running plan that are still to be paid. */
export async function savingsOwed(db: TxClient, userId: string): Promise<number> {
  const a = await db.savingsContribution.aggregate({ where: { userId, status: 'owed', goal: { status: 'active' } }, _sum: { amount: true } });
  return r2(Number(a._sum.amount ?? 0));
}

export interface WalletPosition {
  /** Real money in the main wallet (never below zero). */
  main: number;
  owed: { payments: number; savings: number; total: number };
  /** What the customer sees: main − owed. Below zero when they owe more than they have. */
  balance: number;
}

export async function walletPosition(db: TxClient, userId: string, now = new Date()): Promise<WalletPosition> {
  const [wallet, payments, savings] = await Promise.all([ensureWallet(db, userId), repaymentsOwed(db, userId, now), savingsOwed(db, userId)]);
  const main = Number(wallet.mainBalance);
  const total = r2(payments + savings);
  return { main, owed: { payments, savings, total }, balance: r2(main - total) };
}
