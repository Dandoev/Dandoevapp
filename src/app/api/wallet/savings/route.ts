import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { savingsOverview } from '@/lib/plan-savings';
import { walletPosition } from '@/lib/wallet-owed';

/**
 * GET /api/wallet/savings
 * View Locked Savings and Unlock status, and what their own savings plans hold.
 */
export const GET = withAuth(
  async (req: NextRequest, ctx: ApiContext) => {
    try {
      const [{ plan, own, ownSaved, total }, position] = await Promise.all([savingsOverview(ctx.user.sub), walletPosition(prisma, ctx.user.sub)]);
      return NextResponse.json({
        success: true,
        data: {
          mainBalance: position.balance, // less what they owe; can be a minus
          lockedSaving: plan.saved,
          savedSoFar: plan.saved, // Helper mapping name
          lockedUntil: plan.lockedUntil ? plan.lockedUntil.toISOString() : 'No active restriction',
          loanStatus: plan.loanStatus ?? 'none',
          savingsPerDay: plan.perDay,
          savingsPlan: plan.savingsPlan,
          dailyStats: plan.days,
          // Savings plans they started themselves, and everything saved together.
          own: own.map((g) => ({ id: g.id, amount: g.amount, intervalDays: g.intervalDays, source: g.source, savedAmount: g.savedAmount, releaseDate: g.releaseDate, missedCount: g.missedCount, days: g.days })),
          ownSaved,
          totalSaved: total,
        },
      });
    } catch (error) {
      logger.error({ error, userId: ctx.user.sub }, 'Savings fetch error');
      return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
  }
);
