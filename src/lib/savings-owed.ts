// ============================================================
// Paying savings-plan contributions from the wallet, in full or in part.
// A contribution row holds what is still to be saved for that day. When the wallet has only some
// of it, that part becomes its own "collected" row and the rest stays. Only money received counts
// as saved, and it earns interest from the day it was received.
//
// Status: pending (being collected) → collected, or owed (wallet and bank both short; it shows
// as a minus in the wallet). "missed" is never collected: contributions from before owed ones
// were kept, and those of a plan that has ended.
// savings_goals.missedCount goes up when a contribution becomes owed and down when it is paid.
// ============================================================
import crypto from 'crypto';
import prisma from './prisma';
import logger from './logger';
import { postLedgerEntries } from './ledger';
import { ensureWallet, withdrawableBalance } from './wallet';

const r2 = (n: number) => Math.round(n * 100) / 100;

class Changed extends Error {}

/**
 * Take what the wallet has towards one contribution (bonus money can't be saved).
 * Null: it isn't waiting to be paid, or something else just changed it; nothing was taken.
 */
export async function payContributionFromWallet(reference: string): Promise<{ taken: number; remaining: number } | null> {
  return prisma.$transaction(async (tx) => {
    const c = await tx.savingsContribution.findUnique({ where: { reference } });
    if (!c || (c.status !== 'pending' && c.status !== 'owed')) return null;
    const due = Number(c.amount);
    const { withdrawable } = await withdrawableBalance(tx, c.userId);
    const taken = r2(Math.min(withdrawable, due));
    if (taken <= 0) return { taken: 0, remaining: due };
    const remaining = r2(due - taken);

    // Claim it as we read it; if it changed meanwhile everything here is undone.
    const claim = await tx.savingsContribution.updateMany({
      where: { reference, status: c.status, amount: c.amount },
      data: remaining > 0 ? { amount: remaining } : { status: 'collected', ...(c.status === 'owed' ? { createdAt: new Date() } : {}) },
    });
    if (claim.count === 0) throw new Changed();
    const wallet = await ensureWallet(tx, c.userId);
    const debited = await tx.wallet.updateMany({ where: { id: wallet.id, mainBalance: { gte: taken } }, data: { mainBalance: { decrement: taken } } });
    if (debited.count === 0) throw new Changed();
    if (remaining > 0) {
      await tx.savingsContribution.create({
        data: { goalId: c.goalId, userId: c.userId, amount: taken, status: 'collected', reference: `${reference}-W${crypto.randomUUID().slice(0, 8)}` },
      });
    }
    await postLedgerEntries(tx, [
      { account: `wallet_main:${c.userId}`, debit: taken, credit: 0, reference, details: 'Savings plan contribution' },
      { account: `savings_goal:${c.goalId}`, debit: 0, credit: taken, reference, details: 'Savings plan contribution' },
    ], crypto.randomUUID());
    await tx.savingsGoal.update({
      where: { id: c.goalId },
      data: { savedAmount: { increment: taken }, ...(remaining === 0 && c.status === 'owed' ? { missedCount: { decrement: 1 } } : {}) },
    });
    return { taken, remaining };
  }).catch((e) => {
    if (e instanceof Changed) return null;
    throw e;
  });
}

/** Neither the wallet nor the bank could pay it: it is owed until they can. */
export async function markContributionOwed(goalId: string, reference: string): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const c = await tx.savingsContribution.updateMany({ where: { reference, status: 'pending' }, data: { status: 'owed' } });
    if (c.count === 0) return false;
    await tx.savingsGoal.update({ where: { id: goalId }, data: { missedCount: { increment: 1 } } });
    return true;
  });
}

/** Money just landed in the wallet: pay owed savings, oldest first. Never throws; returns what was taken. */
export async function payOwedSavingsFromWallet(userId: string): Promise<number> {
  let paid = 0;
  try {
    const owed = await prisma.savingsContribution.findMany({
      where: { userId, status: 'owed', goal: { status: 'active' } }, orderBy: { reference: 'asc' }, select: { reference: true },
    });
    for (const c of owed) {
      if (!c.reference) continue;
      const r = await payContributionFromWallet(c.reference);
      if (!r) continue;
      paid += r.taken;
      if (r.remaining > 0) break; // the wallet has run out
    }
  } catch (error) {
    logger.child({ service: 'savings-owed', userId }).warn({ error: (error as Error).message }, 'Owed savings could not be paid from the wallet');
  }
  return r2(paid);
}
