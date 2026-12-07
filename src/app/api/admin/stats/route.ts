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
        prisma.user.count(),
        prisma.loan.count({ where: { status: 'active' } }),
        prisma.loan.count({ where: { status: { in: ['pending', 'under_review'] } } }),
        prisma.order.count(),
        prisma.loan.groupBy({
          by: ['status'],
          _count: { status: true },
        }),
        prisma.user.findMany({
          select: { id: true, firstName: true, lastName: true, email: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: 10,
        }),
      ]);

      // Calculate revenue from successful transactions
      const revenueResult = await prisma.paymentTransaction.aggregate({
        _sum: { amount: true },
        where: { status: 'success' },
      });

      const totalRevenue = Number(revenueResult._sum.amount || 0);

      // Default rate
      const totalLoans = await prisma.loan.count({ where: { status: { not: 'pending' } } });
      const defaulted = await prisma.loan.count({ where: { status: 'defaulted' } });
      const defaultRate = totalLoans > 0 ? (defaulted / totalLoans) * 100 : 0;

      // Last 6 months: money received and new applications per month.
      const since = new Date();
      since.setDate(1);
      since.setHours(0, 0, 0, 0);
      since.setMonth(since.getMonth() - 5);
      const [paidTx, newLoans, orderBikes, loanBikes, bikesInStock] = await Promise.all([
        prisma.paymentTransaction.findMany({ where: { status: 'success', createdAt: { gte: since } }, select: { amount: true, createdAt: true } }),
        prisma.loan.findMany({ where: { createdAt: { gte: since } }, select: { createdAt: true } }),
        // Top bikes: paid orders plus approved / running plans.
        prisma.order.groupBy({ by: ['bikeId'], where: { status: { notIn: ['pending', 'cancelled'] } }, _count: { bikeId: true } }),
        prisma.loan.groupBy({ by: ['bikeId'], where: { status: { in: ['approved', 'active', 'completed'] } }, _count: { bikeId: true } }),
        prisma.bike.aggregate({ _sum: { stockQuantity: true } }).then((r) => Number(r._sum.stockQuantity ?? 0)).catch(() => 0),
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

      return NextResponse.json({
        success: true,
        data: {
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
        },
      });
    } catch (error) {
      logger.error({ error }, 'Failed to fetch admin stats');
      return NextResponse.json({ error: 'Failed to fetch statistics' }, { status: 500 });
    }
  }
);
