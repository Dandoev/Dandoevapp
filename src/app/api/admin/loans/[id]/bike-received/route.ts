import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { startRepaymentsNow } from '@/lib/plan-start';
import { assertDirectDebitForHandover, DirectDebitError } from '@/lib/direct-debit';
import { recordStaffOnlyHandover } from '@/lib/handover';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/**
 * POST /api/admin/loans/[id]/bike-received
 * Staff record that the customer has their bike (e.g. delivered but they never tapped
 * "Confirm delivery"). Repayments start today: the first is due today, then weekly.
 */
export const POST = withRoles(['super_admin', 'finance_admin', 'operations_admin'], async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  try {
    const loan = await prisma.loan.findUnique({ where: { id }, select: { status: true, disbursedAt: true, userId: true } });
    if (!loan) return NextResponse.json({ error: 'Loan not found' }, { status: 404 });
    if (loan.disbursedAt) return NextResponse.json({ error: 'Repayments on this plan have already started.' }, { status: 409 });
    if (loan.status !== 'approved' && loan.status !== 'active') {
      return NextResponse.json({ error: 'Only an approved plan can start.' }, { status: 409 });
    }

    try {
      await assertDirectDebitForHandover(loan.userId, 'staff');
    } catch (e) {
      if (e instanceof DirectDebitError) return NextResponse.json({ error: e.message }, { status: e.status });
      throw e;
    }

    const started = await startRepaymentsNow(id);
    if (!started) return NextResponse.json({ error: 'Repayments could not be started.' }, { status: 409 });

    await recordStaffOnlyHandover(id, ctx.user.sub).catch(() => {});
    await prisma.auditLog.create({
      data: {
        userId: ctx.user.sub,
        action: 'loan_bike_received',
        resource: 'loan',
        resourceId: id,
        details: 'Staff marked the bike as received (not confirmed by the rider in the app); repayments start today.',
      },
    });
    return NextResponse.json({ success: true, message: 'Marked as received. The first payment is due today.' });
  } catch (error) {
    logger.error({ error: (error as Error).message, loanId: id }, 'Could not start repayments');
    return NextResponse.json({ error: 'Could not start repayments.' }, { status: 500 });
  }
});
