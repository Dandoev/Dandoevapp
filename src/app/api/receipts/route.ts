import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { formatReceiptNumber } from '@/lib/receipts';
import prisma from '@/lib/prisma';

/** GET /api/receipts — the signed-in customer's receipts, newest first. */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const receipts = await prisma.receipt.findMany({
    where: { userId: ctx.user.sub },
    orderBy: { issuedAt: 'desc' },
    select: {
      id: true, number: true, type: true, status: true, issuedAt: true, amountPaid: true, totalPrice: true, balanceRemaining: true,
      bikeUnit: { select: { chassisNumber: true, bike: { select: { name: true } } } },
    },
  });
  return NextResponse.json({
    success: true,
    data: receipts.map((r) => ({
      id: r.id,
      receiptNumber: formatReceiptNumber(r.number),
      type: r.type,
      status: r.status,
      issuedAt: r.issuedAt,
      amountPaid: Number(r.amountPaid),
      totalPrice: Number(r.totalPrice),
      balanceAtIssue: Number(r.balanceRemaining),
      bikeName: r.bikeUnit.bike.name,
      chassisNumber: r.bikeUnit.chassisNumber,
    })),
  });
});
