import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { LIVE_USER, startOfLagosToday, stillOwed } from '@/lib/admin-figures';

/**
 * GET /api/admin/loans/delinquent
 * Every payment due before today and not paid in full (a failed or part payment too, not only those
 * past their grace period), and the real totals for the cards on the Defaults page.
 */
export const GET = withRoles(
  ['super_admin', 'finance_admin', 'compliance_officer'],
  async (req: NextRequest, ctx: ApiContext) => {
    try {
      const overdueRepayments = await prisma.repayment.findMany({
        where: {
          status: { not: 'paid' },
          dueDate: { lt: startOfLagosToday() },
          // Nothing is due until the customer has the bike.
          loanRelation: { disbursedAt: { not: null }, status: { in: ['active', 'defaulted'] }, user: LIVE_USER },
        },
        include: {
          loanRelation: {
            include: {
              user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
              bike: { select: { id: true, name: true, brand: true } },
            },
          },
        },
        orderBy: { dueDate: 'asc' },
      });

      // Calculate total at-risk amount
      const totalAtRisk = overdueRepayments.reduce(
        (acc: number, r: any) => acc + stillOwed(r),
        0
      );
      const [remindersSent, inDefault, legalCases] = await Promise.all([
        prisma.notification.count({ where: { type: { in: ['repayment_reminder', 'overdue_payment'] }, createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } } }),
        prisma.loan.count({ where: { status: 'defaulted', user: LIVE_USER } }),
        prisma.recoveryCase.count({ where: { stage: 'legal_action', status: { in: ['active', 'on_hold'] } } }),
      ]);

      return NextResponse.json({
        success: true,
        data: {
          count: overdueRepayments.length,
          totalAtRisk,
          remindersSent,
          inDefault,
          legalCases,
          repayments: overdueRepayments.map((r: any) => ({
             repaymentId: r.id,
             amount: Number(r.amount),
             amountPaid: Number(r.amountPaid),
             lateFee: Number(r.lateFee),
             owed: stillOwed(r),
             dueDate: r.dueDate,
             daysOverdue: Math.max(1, Math.round((startOfLagosToday().getTime() - startOfLagosToday(new Date(r.dueDate)).getTime()) / 86_400_000)),
             loanId: r.loanId,
             user: r.loanRelation.user,
             bike: r.loanRelation.bike,
          })),
        },
      });
    } catch (error) {
      logger.error({ error }, 'Failed to fetch delinquent loans');
      return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
  }
);
