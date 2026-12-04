// ============================================================
// What each verification (KYC) level allows, like account tiers in a fintech app.
// A rider picks a bike and a plan first; when they apply we check their level allows it:
//   - the total borrowed at once (open plans + this one) ≤ the level's limit
//   - bikes on plans at once (open plans + this one) ≤ the level's limit
// If not, they're told which level unlocks it. Admins set the limits in Loan Settings.
// ============================================================
import prisma from './prisma';
import { getLoanTerms } from './loan-settings';
import { getKycProgress, type KycProgress } from './kyc-levels';
import type { LoanTerms } from './loan-terms';

export type LevelLimit = { level: 1 | 2 | 3; maxLoan: number; maxBikes: number; needs: string };

/** What the rider does for each level (shown on "what this level unlocks"). */
const NEEDS: Record<1 | 2 | 3, string> = {
  1: 'Your details and your work',
  2: 'A selfie, your NIN and your BVN',
  3: 'Proof of address',
};

export function levelLimits(terms: Pick<LoanTerms, 'level1MaxLoan' | 'level1MaxBikes' | 'level2MaxLoan' | 'level2MaxBikes' | 'level3MaxLoan' | 'level3MaxBikes'>): LevelLimit[] {
  return [
    { level: 1, maxLoan: terms.level1MaxLoan, maxBikes: terms.level1MaxBikes, needs: NEEDS[1] },
    { level: 2, maxLoan: terms.level2MaxLoan, maxBikes: terms.level2MaxBikes, needs: NEEDS[2] },
    { level: 3, maxLoan: terms.level3MaxLoan, maxBikes: terms.level3MaxBikes, needs: NEEDS[3] },
  ];
}

/** Plans that still count against the limits (not finished, rejected or cancelled). */
const OPEN = ['pending', 'under_review', 'approved', 'active', 'defaulted'] as const;

export async function openPlans(userId: string): Promise<{ bikes: number; amount: number }> {
  const loans = await prisma.loan.findMany({
    where: { userId, status: { in: [...OPEN] } },
    select: { loanAmount: true },
  });
  return { bikes: loans.length, amount: loans.reduce((s, l) => s + Number(l.loanAmount), 0) };
}

export type LimitCheck =
  | { ok: true }
  | { ok: false; needLevel: 1 | 2 | 3 | null; message: string };

/** The lowest level that allows a plan of this size, given what's already open. null = none does. */
export function levelNeeded(limits: LevelLimit[], open: { bikes: number; amount: number }, principal: number): 1 | 2 | 3 | null {
  const fit = limits.find((l) => open.bikes + 1 <= l.maxBikes && open.amount + principal <= l.maxLoan);
  return fit ? fit.level : null;
}

export function checkLimits(level: KycProgress['verifiedLevel'], limits: LevelLimit[], open: { bikes: number; amount: number }, principal: number): LimitCheck {
  const need = levelNeeded(limits, open, principal);
  if (need === null) {
    const top = limits[limits.length - 1];
    return {
      ok: false,
      needLevel: null,
      message: open.bikes + 1 > top.maxBikes
        ? `You already have ${open.bikes} bike${open.bikes === 1 ? '' : 's'} on a plan, the most we allow. Finish a plan first.`
        : 'This plan is more than we can lend right now. Choose a cheaper bike or pay more up front.',
    };
  }
  if (level >= need) return { ok: true };
  return {
    ok: false,
    needLevel: need,
    message: level === 0
      ? `Verify your account to apply. This plan needs Level ${need}.`
      : `This plan needs Level ${need}. You're on Level ${level}. Finish Level ${need} in Verify your account, then apply.`,
  };
}

/** Everything the app shows: the rider's level, every level's limits, and what's already in use. */
export async function kycLimitsFor(userId: string, progress?: KycProgress) {
  const [p, terms, open] = await Promise.all([progress ?? getKycProgress(userId), getLoanTerms(), openPlans(userId)]);
  const limits = levelLimits(terms);
  const current = limits.find((l) => l.level === p.verifiedLevel) ?? null;
  return {
    level: p.verifiedLevel,
    limits,
    current: current ? { maxLoan: current.maxLoan, maxBikes: current.maxBikes } : { maxLoan: 0, maxBikes: 0 },
    open,
  };
}
