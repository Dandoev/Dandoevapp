import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { generateCSV } from '@/lib/reporting';
import { customerStatusNow, LIVE_USER, stillOwed } from '@/lib/admin-figures';

/**
 * GET /api/admin/reports/export — Export CSV reports
 */
export const GET = withRoles(
  ['super_admin', 'finance_admin'],
  async (req: NextRequest, ctx: ApiContext) => {
    const { searchParams } = new URL(req.url);
    const type = searchParams.get('type') || 'loans';
    const log = logger.child({ requestId: ctx.requestId, action: 'export_report', type });

    try {
      let data: any[] = [];
      let filename = `export-${type}-${new Date().toISOString().split('T')[0]}.csv`;

      switch (type) {
        case 'loans':
          const loans = await prisma.loan.findMany({
            where: { user: LIVE_USER },
            orderBy: { createdAt: 'desc' },
            include: { user: { select: { firstName: true, lastName: true, email: true } } },
          });
          data = loans.map(l => ({
            id: l.id,
            userName: `${l.user.firstName} ${l.user.lastName}`,
            userEmail: l.user.email,
            amount: Number(l.loanAmount),
            tenure: l.tenure,
            status: l.status,
            createdAt: l.createdAt.toISOString(),
          }));
          break;

        case 'users':
          const users = await prisma.user.findMany({
            where: { ...LIVE_USER, role: 'customer' },
            orderBy: { createdAt: 'desc' },
            select: { loans: { where: { status: { in: ['active', 'defaulted'] } }, select: { status: true } }, id: true, firstName: true, lastName: true, email: true, phone: true, customerStatus: true, kycStatus: true, createdAt: true },
          });
          data = users.map(({ loans: running, ...u }) => ({
            ...u,
            customerStatus: customerStatusNow(u.customerStatus, running),
            createdAt: u.createdAt.toISOString(),
          }));
          break;

        case 'repayments':
          const repayments = await prisma.repayment.findMany({
            // Plans whose bike was picked up: a rejected plan's old schedule was never due.
            where: { loanRelation: { disbursedAt: { not: null } } },
            orderBy: [{ loanId: 'asc' }, { installmentNumber: 'asc' }],
            include: { loanRelation: { include: { user: true } } },
          });
          data = repayments.map(r => ({
            repaymentId: r.id,
            userName: `${r.loanRelation.user.firstName} ${r.loanRelation.user.lastName}`,
            loanId: r.loanId,
            amount: Number(r.amount),
            lateFee: Number(r.lateFee),
            amountPaid: Number(r.amountPaid),
            stillOwed: stillOwed(r),
            status: r.status,
            dueDate: r.dueDate.toISOString(),
          }));
          break;

        default:
          return NextResponse.json({ error: 'Invalid report type' }, { status: 400 });
      }

      const csvContent = generateCSV(data);
      const headers = new Headers();
      headers.set('Content-Type', 'text/csv');
      headers.set('Content-Disposition', `attachment; filename="${filename}"`);

      return new NextResponse(csvContent, { status: 200, headers });
    } catch (error) {
      log.error({ error }, 'Failed to generate export');
      return NextResponse.json({ error: 'Failed to generate report' }, { status: 500 });
    }
  }
);
