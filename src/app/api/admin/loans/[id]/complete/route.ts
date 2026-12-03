import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { issueReceipt, loanPaymentPosition, formatReceiptNumber, ReceiptError } from '@/lib/receipts';
import { enqueueNotification } from '@/lib/queue';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/**
 * POST /api/admin/loans/[id]/complete
 * Close a fully paid BNPL agreement and transfer ownership of the bike to the customer:
 * the loan is marked completed and an ownership transfer receipt is issued and emailed.
 */
export const POST = withRoles(['super_admin', 'finance_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const log = logger.child({ requestId: ctx.requestId, route: 'admin/loans/[id]/complete', loanId: id });

  try {
    const loan = await prisma.loan.findUnique({
      where: { id },
      include: { receipts: { where: { status: 'issued' }, select: { type: true, bikeUnitId: true } } },
    });
    if (!loan) return NextResponse.json({ error: 'Agreement not found' }, { status: 404 });
    if (!['active', 'approved', 'completed'].includes(loan.status)) {
      return NextResponse.json({ error: `This agreement is ${loan.status}; it can't be completed.` }, { status: 409 });
    }

    const position = await loanPaymentPosition(id);
    if (!position.fullyPaid) {
      return NextResponse.json(
        { error: `Not fully paid yet: ₦${position.balance.toLocaleString()} outstanding, ${position.installmentsTotal - position.installmentsPaid} instalment(s) unpaid.` },
        { status: 409 }
      );
    }

    const sale = loan.receipts.find((r) => r.type === 'bnpl_sale');
    if (!sale) return NextResponse.json({ error: 'No bike has been allocated under this agreement yet.' }, { status: 409 });
    if (loan.receipts.some((r) => r.type === 'ownership_transfer')) {
      return NextResponse.json({ error: 'Ownership has already been transferred.' }, { status: 409 });
    }

    if (loan.status !== 'completed') {
      await prisma.$transaction(async (tx) => {
        await tx.loan.update({ where: { id }, data: { status: 'completed', completedAt: new Date() } });
        await tx.auditLog.create({
          data: { userId: ctx.user.sub, action: 'loan_completed', resource: 'loan', resourceId: id, details: 'BNPL agreement fully paid and completed.' },
        });
      });
    }

    const admin = await prisma.user.findUnique({ where: { id: ctx.user.sub }, select: { firstName: true, lastName: true } });
    const receiptId = await issueReceipt({
      type: 'ownership_transfer',
      bikeUnitId: sale.bikeUnitId,
      loanId: id,
      admin: { id: ctx.user.sub, name: admin ? `${admin.firstName} ${admin.lastName}`.trim() : 'DandoEv staff' },
    });
    const receipt = await prisma.receipt.findUnique({ where: { id: receiptId }, select: { number: true, emailedAt: true } });

    await enqueueNotification({
      userId: loan.userId,
      type: 'loan_completed',
      title: 'Your bike is fully paid — it’s yours! 🎉',
      message: 'Congratulations on completing your BNPL plan. Ownership of your bike has been transferred to you. Your final receipt is in your account under My receipts.',
      channels: ['push'],
    }).catch(() => null);

    log.info({ receiptId }, 'Loan completed and ownership transferred');
    return NextResponse.json({
      success: true,
      data: { receiptId, receiptNumber: receipt ? formatReceiptNumber(receipt.number) : null, emailed: !!receipt?.emailedAt },
    });
  } catch (error: any) {
    if (error instanceof ReceiptError) return NextResponse.json({ error: error.message }, { status: error.status });
    log.error({ error: error.message }, 'Failed to complete loan');
    return NextResponse.json({ error: 'Failed to complete the agreement' }, { status: 500 });
  }
});
