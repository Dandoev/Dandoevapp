import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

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
        activeLoans,
        pendingApplications,
        totalOrders,
        loansByStatus,
        recentUsers,
      ] = await Promise.all([
        // Deleted accounts stay as anonymised rows; they are not users any more.
        prisma.user.count({ where: { NOT: { email: { endsWith: '@deleted.invalid' } } } }),
        prisma.loan.count({ where: { status: 'active' } }),
        prisma.loan.count({ where: { status: { in: ['pending', 'under_review'] } } }),
        prisma.order.count(),
        prisma.loan.groupBy({
          by: ['status'],
          _count: { status: true },
        }),
        prisma.user.findMany({
          where: { NOT: { email: { endsWith: '@deleted.invalid' } } },
          select: { id: true, firstName: true, lastName: true, email: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 10,
        }),
      ]);

      // Calculate revenue from successful transactions
      // (Withdrawals and refunds paid out to customers are payment records too: not money in.)
      const isPayout = (m: unknown) => (m as { kind?: string } | null)?.kind === 'payout';
      const received = await prisma.paymentTransaction.findMany({ where: { status: 'success' }, select: { amount: true, metadata: true } });
      const totalRevenue = received.filter((t) => !isPayout(t.metadata)).reduce((s, t) => s + Number(t.amount), 0);

      // Default rate
      const totalLoans = await prisma.loan.count({ where: { status: { not: 'pending' } } });
      const defaulted = await prisma.loan.count({ where: { status: 'defaulted' } });
      const defaultRate = totalLoans > 0 ? (defaulted / totalLoans) * 100 : 0;

      // Last 6 months: money received and new applications per month.
      const since = new Date();
      since.setDate(1);
      since.setHours(0, 0, 0, 0);
      since.setMonth(since.getMonth() - 5);
      const [paidTx, newLoans, orderBikes, loanBikes, bikesInStock, bikeModels] = await Promise.all([
        prisma.paymentTransaction.findMany({ where: { status: 'success', createdAt: { gte: since } }, select: { amount: true, createdAt: true, metadata: true } }).then((r) => r.filter((t) => !isPayout(t.metadata))),
        prisma.loan.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true } }),
        // Top bikes: paid orders plus approved / running plans.
        prisma.order.groupBy({ by: ['bikeId'], where: { status: { notIn: ['pending', 'cancelled'] } }, _count: { bikeId: true } }),
        prisma.loan.groupBy({ by: ['bikeId'], where: { status: { in: ['approved', 'active', 'completed'] } }, _count: { bikeId: true } }),
        prisma.bike.aggregate({ _sum: { stockQuantity: true } }).then((r) => Number(r._sum.stockQuantity ?? 0)).catch(() => 0),
        prisma.bike.count().catch(() => 0),
      ]);
      const monthKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}`;
      const monthlyRevenue = Array.from({ length: 6 }, (_, i) => {
        const d = new Date(since);
        d.setMonth(since.getMonth() + i);
        return { key: monthKey(d), month: d.toLocaleString('en-NG', { month: 'short' }), revenue: 0, loans: 0 };
      });
      for (const t of paidTx) { const m = monthlyRevenue.find((x) => x.key === monthKey(t.createdAt)); if (m) m.revenue += Number(t.amount); }
      for (const l of newLoans) { const m = monthlyRevenue.find((x) => x.key === monthKey(l.createdAt)); if (m) m.loans += 1; }

      const sales = new Map<string, number>();
      for (const o of orderBikes) if (o.bikeId) sales.set(o.bikeId, (sales.get(o.bikeId) ?? 0) + o._count.bikeId);
      for (const l of loanBikes) if (l.bikeId) sales.set(l.bikeId, (sales.get(l.bikeId) ?? 0) + l._count.bikeId);
      const topIds = [...sales.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
      const names = await prisma.bike.findMany({ where: { id: { in: topIds.map(([id]) => id) } }, select: { id: true, name: true } });
      const topBikes = topIds.map(([id, count]) => ({ name: names.find((b) => b.id === id)?.name ?? 'Bike', sales: count }));

      // ---- Key metrics: all worked out from the records, nothing typed in ----
      const DECIDED_OK = ['approved', 'active', 'completed', 'defaulted'] as const;
      const now = new Date();
      const [granted, rejectedCount, riskAgg, dueReps, savingsRows, lockedAgg, savers] = await Promise.all([
        prisma.loan.aggregate({ where: { status: { in: [...DECIDED_OK] } }, _avg: { loanAmount: true, tenure: true }, _count: { _all: true } }),
        prisma.loan.count({ where: { status: 'rejected' } }),
        prisma.loan.aggregate({ where: { riskScore: { not: null } }, _avg: { riskScore: true }, _count: { riskScore: true } }),
        // Payments that were due by now (or already paid): were they paid on or before the due date?
        prisma.repayment.findMany({ where: { OR: [{ status: 'paid' }, { dueDate: { lt: now } }] }, select: { status: true, dueDate: true, paidDate: true } }),
        // Optional savings plans chosen on applications (saved with the application).
        prisma.systemConfig.findMany({ where: { key: { startsWith: 'loan_savings_plan:' } }, select: { key: true, value: true } }),
        prisma.wallet.aggregate({ _sum: { lockedSaving: true } }),
        prisma.wallet.count({ where: { lockedSaving: { gt: 0 } } }),
      ]);
      const allApplications = await prisma.loan.count();
      const decided = granted._count._all + rejectedCount;
      const paidOnTime = dueReps.filter((r) => r.status === 'paid' && r.paidDate && r.paidDate <= new Date(r.dueDate.getTime() + 86_400_000)).length;

      // Savings plans on applications that are still open or running (not rejected / cancelled).
      const planLoanIds = savingsRows.map((r) => r.key.slice('loan_savings_plan:'.length));
      const liveLoans = planLoanIds.length
        ? await prisma.loan.findMany({ where: { id: { in: planLoanIds }, status: { in: ['pending', 'under_review', 'approved', 'active'] } }, select: { id: true } })
        : [];
      const live = new Set(liveLoans.map((l) => l.id));
      let plannedMonthly = 0;
      const byType: Record<string, number> = {};
      for (const r of savingsRows) {
        try {
          const q = JSON.parse(r.value) as { type?: string; monthlyContribution?: number };
          if (!q.type || q.type === 'none') continue;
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
        averageRiskScore: riskAgg._count.riskScore ? Math.round(Number(riskAgg._avg.riskScore ?? 0)) : null,
        savings: {
          applicationsWithPlan: withSavings,
          applications: allApplications,
          percentOfApplications: allApplications ? Math.round((withSavings / allApplications) * 1000) / 10 : null,
          byType,
          plannedMonthly,
          lockedTotal: Number(lockedAgg._sum.lockedSaving ?? 0),
          customersSaving: savers,
        },
      };

      return NextResponse.json({
        success: true,
        data: {
          metrics,
          totalUsers,
          activeLoans,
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
