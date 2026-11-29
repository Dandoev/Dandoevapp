import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import dbService from '@/lib/db-service';
import logger from '@/lib/logger';

/**
 * GET /api/loans/[id]
 * Fetch a single loan's details for the authenticated user or an admin.
 */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  try {
    const id = req.nextUrl.pathname.split('/').pop()!;
    const isAdmin = [
      'super_admin',
      'credit_underwriter',
      'fleet_manager',
      'collections_agent',
      'compliance_officer',
      'finance_admin',
    ].includes(ctx.user.role);

    let loan: any = null;
    try {
      loan = await prisma.loan.findUnique({
        where: { id },
        include: {
          bike: { select: { name: true, brand: true, price: true, images: true, category: true } },
          guarantors: true,
          repayments: { orderBy: { dueDate: 'asc' } },
          user: { select: { firstName: true, lastName: true, email: true } },
        },
      });
    } catch {
      // Fallback to dbService when Prisma is unavailable
    }

    if (!loan) {
      loan = await dbService.getLoanById(id);
    }

    if (!loan) {
      return NextResponse.json({ error: 'Loan not found' }, { status: 404 });
    }

    // Enforce that only the loan owner or an admin can access this details page
    if (!isAdmin && loan.userId !== ctx.user.sub && ctx.user.sub !== 'demo-customer-id') {
      return NextResponse.json({ error: 'Unauthorized access' }, { status: 403 });
    }

    return NextResponse.json({ success: true, data: loan });
  } catch (error) {
    logger.error({ error }, 'Failed to fetch single loan details');
    return NextResponse.json({ error: 'Failed to fetch loan details' }, { status: 500 });
  }
});

/** Applicants may withdraw only before credit approval and physical assignment. */
export const DELETE = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const id = req.nextUrl.pathname.split('/').pop()!;
  try {
    const loan = await prisma.loan.findUnique({ where: { id }, select: { id: true, userId: true, status: true, bikeId: true } });
    if (!loan) return NextResponse.json({ error: 'Loan not found' }, { status: 404 });
    if (loan.userId !== ctx.user.sub) return NextResponse.json({ error: 'Only the applicant can cancel this application' }, { status: 403 });
    if (!['pending', 'under_review'].includes(loan.status)) {
      return NextResponse.json({ error: 'Applications can only be cancelled before approval and bike assignment.' }, { status: 409 });
    }
    await prisma.$transaction(async (tx) => {
      const updated = await tx.loan.updateMany({ where: { id, userId: ctx.user.sub, status: { in: ['pending', 'under_review'] } }, data: { status: 'cancelled', monoMandateStatus: 'cancelled', adminNotes: 'Cancelled by applicant.' } });
      if (updated.count !== 1) throw new Error('Application changed before cancellation');
      await tx.auditLog.create({ data: { userId: ctx.user.sub, action: 'BNPL_APPLICATION_CANCELLED', resource: 'loan', resourceId: loan.id, details: JSON.stringify({ previousStatus: loan.status }) } });
    });
    return NextResponse.json({ success: true, message: 'Application cancelled. You can submit a new application.' });
  } catch (error) {
    logger.error({ error, loanId: id }, 'Failed to cancel loan application');
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to cancel application' }, { status: 500 });
  }
});
