import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { renderReceiptHtml, type ReceiptSnapshot } from '@/lib/receipts';
import prisma from '@/lib/prisma';

const STAFF_ROLES = ['super_admin', 'operations_admin', 'finance_admin', 'compliance_officer'];

/**
 * GET /api/receipts/[id]
 * The receipt as printable HTML. Customers can open their own; staff can open any.
 */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const receipt = await prisma.receipt.findUnique({ where: { id } });

  const isStaff = STAFF_ROLES.includes(ctx.user.role);
  if (!receipt || (receipt.userId !== ctx.user.sub && !isStaff)) {
    return NextResponse.json({ error: 'Receipt not found' }, { status: 404 });
  }

  const snapshot = receipt.snapshot as unknown as ReceiptSnapshot;
  const html = renderReceiptHtml(
    snapshot,
    receipt.status === 'voided' && receipt.voidedAt ? { voided: { at: receipt.voidedAt.toISOString(), reason: receipt.voidReason || '' } } : {}
  );

  return NextResponse.json({
    success: true,
    data: {
      receiptNumber: snapshot.receiptNumber,
      type: receipt.type,
      status: receipt.status,
      html,
      ...(isStaff ? { emailedAt: receipt.emailedAt, emailError: receipt.emailError } : {}),
    },
  });
});
