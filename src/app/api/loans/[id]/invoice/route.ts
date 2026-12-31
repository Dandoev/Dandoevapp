import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { ensurePickupInvoice, formatInvoiceNumber, invoiceViewUrl } from '@/lib/invoices';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/**
 * GET /api/loans/:id/invoice
 * The rider's copy of their invoice: number, date and a link to view / save it as PDF.
 * date: the day they picked up the bike; null until they have.
 * 404 until the application is approved.
 */
export const GET = withAuth(async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const find = () => prisma.invoice.findFirst({
    where: { loanId: id, userId: ctx.user.sub },
    select: { id: true, number: true, voidedAt: true, loan: { select: { disbursedAt: true } } },
  });
  let invoice = await find();
  if (!invoice && (await prisma.loan.count({ where: { id, userId: ctx.user.sub } }))) {
    await ensurePickupInvoice(id).catch((e) => logger.error({ error: (e as Error).message, loanId: id }, 'Issuing a missing invoice failed'));
    invoice = await find();
  }
  if (!invoice) return NextResponse.json({ error: 'No invoice yet. It is issued when your application is approved.' }, { status: 404 });
  return NextResponse.json({
    success: true,
    data: {
      number: formatInvoiceNumber(invoice.number),
      date: invoice.loan.disbursedAt,
      voided: !!invoice.voidedAt,
      viewUrl: invoiceViewUrl(invoice.id),
    },
  });
});
