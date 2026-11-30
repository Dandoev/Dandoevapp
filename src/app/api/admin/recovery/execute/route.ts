import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import dbService from '@/lib/db-service';
import prisma from '@/lib/prisma';
import { collectRepaymentById, runRepaymentCollectionSweep } from '@/lib/collection-service';
import logger from '@/lib/logger';

/**
 * POST /api/admin/recovery/execute
 * Execute collections & debt recovery actions (WhatsApp, Direct Debit Sweep, Guarantor Escalation)
 */
export const POST = withRoles(
  ['super_admin', 'collections_agent', 'finance_admin'],
  async (req: NextRequest, ctx: ApiContext) => {
    try {
      const body = await req.json();
      const { actionType, repaymentId, userId } = body;

      if (!actionType) {
        return NextResponse.json({ error: 'Action type is required' }, { status: 400 });
      }

      if (actionType === 'direct_debit_retry') {
        if (!repaymentId) return NextResponse.json({ error: 'Repayment ID is required' }, { status: 400 });
        const repayment = await prisma.repayment.findUnique({
          where: { id: repaymentId },
          include: { loanRelation: { include: { user: { include: { wallet: true } } } } },
        });
        if (!repayment) return NextResponse.json({ error: 'Repayment record not found' }, { status: 404 });
        const collection = await collectRepaymentById(repayment);
        await prisma.auditLog.create({ data: {
          userId: ctx.user.sub,
          action: 'DIRECT_DEBIT_RETRY',
          resource: 'repayment',
          resourceId: repaymentId,
          details: JSON.stringify({ result: collection.status || collection.method || 'submitted', borrowerUserId: repayment.userId }),
        } });
        const success = collection.success || collection.status === 'pending_settlement' || collection.status === 'already_processing';
        return NextResponse.json({
          success,
          message: collection.success
            ? 'Repayment collection submitted successfully.'
            : collection.status === 'pending_settlement' || collection.status === 'already_processing'
              ? 'A collection is already processing. Wait for settlement before retrying.'
              : 'The repayment could not be collected. The borrower has been notified.',
          status: collection.status,
          method: collection.method,
        }, { status: success ? 200 : 422 });
      }

      if (actionType === 'batch_direct_debit_sweep') {
        const sweep = await runRepaymentCollectionSweep();
        return NextResponse.json({
          success: true,
          message: `Collection sweep completed: ${sweep.successCount} collected, ${sweep.pendingCount} processing, ${sweep.failCount} failed.`,
          data: sweep,
        });
      }

      const result = await dbService.executeRecoveryAction(actionType, repaymentId, userId);

      return NextResponse.json({
        success: true,
        message: result.message,
        actionType,
      });
    } catch (error) {
      logger.error({ error }, 'Failed to execute recovery action');
      return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
  }
);
