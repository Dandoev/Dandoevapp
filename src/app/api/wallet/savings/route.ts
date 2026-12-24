import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { ensureWallet } from '@/lib/wallet';
import { walletPosition } from '@/lib/wallet-owed';

/**
 * GET /api/wallet/savings
 * View Locked Savings and Unlock status.
 */
export const GET = withAuth(
  async (req: NextRequest, ctx: ApiContext) => {
    try {
      const wallet = await ensureWallet(prisma, ctx.user.sub);

      const activeLoan = await prisma.loan.findFirst({
        where: { userId: ctx.user.sub, status: { in: ['active', 'approved'] } },
        include: { repayments: { orderBy: { dueDate: 'desc' }, take: 1 } },
      });

      const nextUnlockDate = activeLoan?.repayments[0]?.dueDate || null;

      let [collectedCount, missedCount, pendingCount] = await Promise.all([
        prisma.dailySaving.count({ where: { userId: ctx.user.sub, status: 'collected' } }),
        prisma.dailySaving.count({ where: { userId: ctx.user.sub, status: 'missed' } }),
        prisma.dailySaving.count({ where: { userId: ctx.user.sub, status: 'pending' } }),
      ]);

      // Loans approved since Loan Settings collect savings inside each repayment instead of
      // daily records, so count the savings days from the repayments.
      if (activeLoan && collectedCount + missedCount + pendingCount === 0) {
        const days = activeLoan.repaymentIntervalDays === 30 ? 30 : activeLoan.repaymentIntervalDays;
        const byStatus = await prisma.repayment.groupBy({
          by: ['status'],
          where: { loanId: activeLoan.id },
          _count: { _all: true },
        });
        const count = (...st: string[]) => byStatus.filter((r) => st.includes(r.status)).reduce((n, r) => n + r._count._all, 0) * days;
        collectedCount = count('paid');
        missedCount = count('overdue', 'failed');
        pendingCount = count('upcoming', 'partial');
      }

      const savedPlanRow = activeLoan
        ? await prisma.systemConfig.findUnique({ where: { key: `loan_savings_plan:${activeLoan.id}` } }).catch(() => null)
        : null;
      let savingsPlan: Record<string, unknown> | null = null;
      if (savedPlanRow?.value) {
        try { savingsPlan = JSON.parse(savedPlanRow.value); } catch {}
      }

      return NextResponse.json({
        success: true,
        data: {
          mainBalance: (await walletPosition(prisma, ctx.user.sub)).balance, // less what they owe; can be a minus
          lockedSaving: Number(wallet.lockedSaving),
          savedSoFar: Number(wallet.lockedSaving), // Helper mapping name
          lockedUntil: nextUnlockDate ? nextUnlockDate.toISOString() : 'No active restriction',
          loanStatus: activeLoan?.status || 'none',
          savingsPerDay: activeLoan ? Number(activeLoan.savingsPerDay) : 0,
          savingsPlan,
          dailyStats: {
            collected: collectedCount,
            missed: missedCount,
            pending: pendingCount,
            total: collectedCount + missedCount + pendingCount
          }
        },
      });
    } catch (error) {
      logger.error({ error, userId: ctx.user.sub }, 'Savings fetch error');
      return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
  }
);
