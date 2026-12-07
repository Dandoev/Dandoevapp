import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { formatInvoiceNumber, invoiceViewUrl } from '@/lib/invoices';
import prisma from '@/lib/prisma';

/**
 * GET /api/loans/:id/invoice
 * The rider's copy of their invoice: number, date and a link to view / save it as PDF.
 * 404 until the application is approved.
 */
export const GET = withAuth(async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const invoice = await prisma.invoice.findFirst({
    where: { loanId: id, userId: ctx.user.sub },
    select: { id: true, number: true, issuedAt: true, voidedAt: true },
  });
  if (!invoice) return NextResponse.json({ error: 'No invoice yet. It is issued when your application is approved.' }, { status: 404 });
  return NextResponse.json({
    success: true,
    data: {
      number: formatInvoiceNumber(invoice.number),
      issuedAt: invoice.issuedAt,
      voided: !!invoice.voidedAt,
      viewUrl: invoiceViewUrl(invoice.id),
    },
  });
});
