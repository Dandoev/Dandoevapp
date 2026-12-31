import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { isMoneyIn, lagosMonth, lastMonths, LIVE_USER, monoPassRate, RUNNING_LOANS, startOfLagosToday } from '@/lib/admin-figures';

/**
 * GET /api/admin/stats — Dashboard statistics
 * All staff roles.
 */
export const GET = withRoles(
  ['super_admin', 'finance_admin', 'compliance_officer', 'operations_admin'],
  async (req: NextRequest, ctx: ApiContext) => {
    try {
      const [
        totalUsers,
        staffUsers,
        activeLoans,
        loansInDefault,
        awaitingPickup,
        pendingApplications,
        totalOrders,
        loansByStatus,
        recentUsers,
      ] = await Promise.all([
        // Deleted accounts stay as anonymised rows; they are not users any more.
        prisma.user.count({ where: LIVE_USER }),
        prisma.user.count({ where: { ...LIVE_USER, role: { not: 'customer' } } }),
        // The same loans as Applications: not those of deleted accounts.
        prisma.loan.count({ where: { status: { in: [...RUNNING_LOANS] }, user: LIVE_USER } }),
        prisma.loan.count({ where: { status: 'defaulted', user: LIVE_USER } }),
        prisma.loan.count({ where: { status: 'approved', user: LIVE_USER } }),
        prisma.loan.count({ where: { status: { in: ['pending', 'under_review'] }, user: LIVE_USER } }),
        prisma.order.count(),
        prisma.loan.groupBy({
          by: ['status'],
          where: { user: LIVE_USER },
          _count: { status: true },
        }),
        prisma.user.findMany({
          where: LIVE_USER,
          select: { id: true, firstName: true, lastName: true, email: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 10,
        }),
      ]);

      // Calculate revenue from successful transactions
      // (Withdrawals and refunds paid out to customers are payment records too: not money in.)
      const received = await prisma.paymentTransaction.findMany({ where: { status: 'success' }, select: { amount: true, metadata: true, provider: true } });
      const totalRevenue = received.filter(isMoneyIn).reduce((s, t) => s + Number(t.amount), 0);

      // Default rate: of the bikes handed over on a plan, how many are in default now.
      const [plansStarted, plansDefaulted] = await Promise.all([
        prisma.loan.count({ where: { disbursedAt: { not: null }, status: { in: ['active', 'completed', 'defaulted'] } } }),
        prisma.loan.count({ where: { disbursedAt: { not: null }, status: 'defaulted' } }),
      ]);
      const defaultRate = plansStarted > 0 ? (plansDefaulted / plansStarted) * 100 : 0;

      // Last 6 months: money received and new applications per month.
      const { since, months } = lastMonths(6);
      const [paidTx, newLoans, orderBikes, loanBikes, bikesInStock, bikeModels] = await Promise.all([
        prisma.paymentTransaction.findMany({ where: { status: 'success', createdAt: { gte: since } }, select: { amount: true, createdAt: true, metadata: true, provider: true } }).then((r) => r.filter(isMoneyIn)),
        prisma.loan.findMany({ where: { createdAt: { gte: since }, user: LIVE_USER }, select: { createdAt: true } }),
        // Top bikes: every bike on a paid order, plus approved, running and finished plans (in default too: the bike went out).
        prisma.order.groupBy({ by: ['bikeId'], where: { status: { notIn: ['pending', 'cancelled'] }, loanId: null }, _sum: { quantity: true } }),
        prisma.loan.groupBy({ by: ['bikeId'], where: { status: { in: ['approved', 'active', 'completed', 'defaulted'] } }, _count: { bikeId: true } }),
        prisma.bike.aggregate({ _sum: { stockQuantity: true } }).then((r) => Number(r._sum.stockQuantity ?? 0)).catch(() => 0),
        prisma.bike.count().catch(() => 0),
      ]);
      const monthlyRevenue = months.map((m) => ({ ...m, revenue: 0, loans: 0 }));
      for (const t of paidTx) { const m = monthlyRevenue.find((x) => x.key === lagosMonth(t.createdAt)); if (m) m.revenue += Number(t.amount); }
      for (const l of newLoans) { const m = monthlyRevenue.find((x) => x.key === lagosMonth(l.createdAt)); if (m) m.loans += 1; }

      const sales = new Map<string, number>();
      for (const o of orderBikes) if (o.bikeId) sales.set(o.bikeId, (sales.get(o.bikeId) ?? 0) + (o._sum.quantity ?? 0));
      for (const l of loanBikes) if (l.bikeId) sales.set(l.bikeId, (sales.get(l.bikeId) ?? 0) + l._count.bikeId);
      const topIds = [...sales.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
      const names = await prisma.bike.findMany({ where: { id: { in: topIds.map(([id]) => id) } }, select: { id: true, name: true } });
      const topBikes = topIds.map(([id, count]) => ({ name: names.find((b) => b.id === id)?.name ?? 'Bike', sales: count }));

      // ---- Key metrics: all worked out from the records, nothing typed in ----
      const DECIDED_OK = ['approved', 'active', 'completed', 'defaulted'] as const;
      const [granted, rejectedCount, monoChecks, dueReps, savingsRows, walletSavers, goals] = await Promise.all([
        prisma.loan.aggregate({ where: { status: { in: [...DECIDED_OK] } }, _avg: { loanAmount: true, tenure: true }, _count: { _all: true } }),
        prisma.loan.count({ where: { status: 'rejected', user: LIVE_USER } }),
        // Mono's affordability answers, for the risk score. Checks that failed to run have no answer.
        prisma.creditCheck.findMany({ where: { status: 'completed', canAfford: { not: null }, loan: { user: LIVE_USER } }, select: { loanId: true, canAfford: true } }),
        // Only plans whose bike was picked up: nothing is due before that.
        // Payments that were due by now (or already paid): were they paid on or before the due date?
        prisma.repayment.findMany({ where: { loanRelation: { disbursedAt: { not: null } }, OR: [{ status: 'paid' }, { dueDate: { lt: startOfLagosToday() } }] }, select: { status: true, dueDate: true, paidDate: true } }),
        // Optional savings plans chosen on applications (saved with the application).
        prisma.systemConfig.findMany({ where: { key: { startsWith: 'loan_savings_plan:' } }, select: { key: true, value: true } }),
        // Savings held: locked with a bike plan, and customers' own savings plans.
        prisma.wallet.findMany({ where: { lockedSaving: { gt: 0 } }, select: { userId: true, lockedSaving: true } }),
        prisma.savingsGoal.findMany({ where: { status: { in: ['active', 'stopped'] }, savedAmount: { gt: 0 } }, select: { userId: true, savedAmount: true } }),
      ]);
      const allApplications = await prisma.loan.count({ where: { user: LIVE_USER } });
      const decided = granted._count._all + rejectedCount;
      const paidOnTime = dueReps.filter((r) => r.status === 'paid' && r.paidDate && r.paidDate <= new Date(r.dueDate.getTime() + 86_400_000)).length;

      // Savings plans on applications; the monthly figure only counts those still open or running.
      const planLoanIds = savingsRows.map((r) => r.key.slice('loan_savings_plan:'.length));
      const liveLoans = planLoanIds.length
        ? await prisma.loan.findMany({ where: { id: { in: planLoanIds }, user: LIVE_USER }, select: { id: true, status: true } })
        : [];
      const known = new Set(liveLoans.map((l) => l.id));
      const live = new Set(liveLoans.filter((l) => !['rejected', 'completed'].includes(l.status)).map((l) => l.id));
      let plannedMonthly = 0;
      const byType: Record<string, number> = {};
      for (const r of savingsRows) {
        try {
          const q = JSON.parse(r.value) as { type?: string; monthlyContribution?: number };
          if (!q.type || q.type === 'none' || !known.has(r.key.slice('loan_savings_plan:'.length))) continue;
          byType[q.type] = (byType[q.type] ?? 0) + 1;
          if (live.has(r.key.slice('loan_savings_plan:'.length))) plannedMonthly += Number(q.monthlyContribution) || 0;
        } catch { /* unreadable entry: skipped */ }
      }
      const withSavings = Object.values(byType).reduce((a, b) => a + b, 0);

      const metrics = {
        averageLoanSize: granted._count._all ? Number(granted._avg.loanAmount ?? 0) : null,
        averageTenureMonths: granted._count._all ? Math.round(Number(granted._avg.tenure ?? 0) * 10) / 10 : null,
        approvalRatePercent: decided ? Math.round((granted._count._all / decided) * 1000) / 10 : null,
        decidedApplications: decided,
        onTimePaymentPercent: dueReps.length ? Math.round((paidOnTime / dueReps.length) * 1000) / 10 : null,
        paymentsDue: dueReps.length,
        // Shown to staff as the risk score: the share of applications Mono checked that passed.
        riskScore: monoPassRate(monoChecks),
        savings: {
          applicationsWithPlan: withSavings,
          applications: allApplications,
          percentOfApplications: allApplications ? Math.round((withSavings / allApplications) * 1000) / 10 : null,
          byType,
          plannedMonthly,
          lockedTotal: [...walletSavers.map((w) => Number(w.lockedSaving)), ...goals.map((g) => Number(g.savedAmount))].reduce((a, b) => a + b, 0),
          customersSaving: new Set([...walletSavers, ...goals].map((x) => x.userId)).size,
        },
      };

      return NextResponse.json({
        success: true,
        data: {
          metrics,
          totalUsers,
          staffUsers,
          activeLoans,
          loansInDefault,
          awaitingPickup,
          plansStarted,
          plansDefaulted,
          pendingApplications,
          totalOrders,
          totalRevenue,
          defaultRate: Math.round(defaultRate * 100) / 100,
          loansByStatus: loansByStatus.map((l: { status: string; _count: { status: number } }) => ({
            status: l.status,
            count: l._count.status,
          })),
          recentUsers,
          monthlyRevenue: monthlyRevenue.map(({ month, revenue, loans }) => ({ month, revenue, loans })),
          topBikes,
          bikesInStock,
          bikeModels,
        },
      });
    } catch (error) {
      logger.error({ error }, 'Failed to fetch admin stats');
      return NextResponse.json({ error: 'Failed to fetch statistics' }, { status: 500 });
    }
  }
);
