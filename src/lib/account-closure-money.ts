// ============================================================
// Wallet money when a super admin closes a customer's account:
//   1. What they owe is paid from the wallet first (locked savings included),
//      exactly as if the instalments were collected from the wallet.
//   2. What is left is refunded to their own bank account (lib/payouts.ts).
// ============================================================
import crypto from 'crypto';
import prisma from './prisma';
import logger from './logger';
import { creditLockedSavings, debitWalletForRepayment, ensureWallet, unlockSavings, withdrawableBalance } from './wallet';
import { savingsPerRepayment } from './loan-engine';
import { decryptField } from './field-encryption';
import { bankCodeForName, nameMatches, payoutFromWallet, PayoutError, resolveAccount } from './payouts';
import type { TxClient } from './prisma-types';

export const UNPAID_STATUSES = ['upcoming', 'overdue', 'failed', 'partial'] as const;

/** Move all locked savings into the main balance (the account is closing). */
async function unlockAll(tx: TxClient, userId: string, reference: string) {
  const wallet = await ensureWallet(tx, userId);
  const locked = Number(wallet.lockedSaving);
  if (locked > 0) await unlockSavings(tx, userId, locked, reference, 'Savings released: account closed');
}

/** Pay every unpaid instalment from the wallet, oldest first. Plans fully paid become completed. */
export async function payDebtFromWallet(userId: string): Promise<number> {
  const reference = `CLOSE-${crypto.randomUUID()}`;
  return prisma.$transaction(async (tx) => {
    await unlockAll(tx, userId, reference);
    const repayments = await tx.repayment.findMany({
      where: { userId, status: { in: [...UNPAID_STATUSES] } },
      orderBy: [{ dueDate: 'asc' }, { installmentNumber: 'asc' }],
      include: { loanRelation: true },
    });
    let paid = 0;
    const loans = new Set<string>();
    for (const r of repayments) {
      const owe = Math.round((Number(r.amount) + Number(r.lateFee) - Number(r.amountPaid)) * 100) / 100;
      if (owe <= 0) continue;
      await debitWalletForRepayment(tx, userId, owe, r.id, `Loan Repayment #${r.installmentNumber} (Wallet, account closed)`);
      await tx.repayment.update({ where: { id: r.id }, data: { status: 'paid', paidDate: new Date(), amountPaid: { increment: owe }, paymentReference: reference } });
      const savings = savingsPerRepayment(r.loanRelation);
      if (savings > 0) await creditLockedSavings(tx, userId, savings, reference, 'Compulsory Savings allocation from Repayment (account closed)');
      paid += owe;
      loans.add(r.loanId);
    }
    for (const loanId of loans) {
      const left = await tx.repayment.count({ where: { loanId, status: { not: 'paid' } } });
      if (left === 0) await tx.loan.update({ where: { id: loanId }, data: { status: 'completed', completedAt: new Date() } });
    }
    // Savings credited by those instalments are released too, so all of it can be refunded.
    await unlockAll(tx, userId, reference);
    return Math.round(paid * 100) / 100;
  }, { timeout: 30_000 });
}

/** The customer's saved bank account, if it can be paid to. */
export async function refundBank(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true, bankName: true, bankAccountNumber: true, bankAccountName: true } });
  if (!user?.bankName || !user.bankAccountNumber) return null;
  let accountNumber: string;
  try { accountNumber = decryptField(user.bankAccountNumber); } catch { return null; }
  return { bankName: user.bankName, accountNumber, accountName: user.bankAccountName, firstName: user.firstName, lastName: user.lastName };
}

/** Refund everything left in the wallet to the customer's own saved account. */
export async function refundWallet(userId: string, actorId: string) {
  await prisma.$transaction((tx) => unlockAll(tx, userId, `CLOSE-${crypto.randomUUID()}`));
  // Bonus money from DandoEV isn't refunded (it was for payments only).
  const { withdrawable: amount } = await withdrawableBalance(prisma, userId);
  if (amount <= 0) return null;

  const saved = await refundBank(userId);
  if (!saved) throw new PayoutError('No bank account is saved for this customer, so the refund cannot be sent.');
  const code = await bankCodeForName(saved.bankName);
  if (!code) throw new PayoutError(`Paystack does not know the bank "${saved.bankName}". Ask the customer to update their bank account.`);
  const accountName = await resolveAccount(saved.accountNumber, code);
  if (!nameMatches(accountName, saved.firstName, saved.lastName)) {
    throw new PayoutError(`The saved account is in the name "${accountName}", not the customer's. Refunds only go to the customer's own account.`);
  }
  const result = await payoutFromWallet({
    userId, amount, actorId, purpose: 'account_closure_refund', reason: 'DandoEV wallet refund (account closed)',
    bank: { code, name: saved.bankName, accountNumber: saved.accountNumber, accountName },
  });
  logger.info({ userId, amount, status: result.status }, 'Wallet refunded on account closure');
  return result;
}
