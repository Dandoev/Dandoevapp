import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { formatInvoiceNumber, invoiceViewUrl, issueInvoice } from '@/lib/invoices';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const ROLES = ['super_admin', 'finance_admin', 'compliance_officer', 'operations_admin'];

async function view(loanId: string) {
  const inv = await prisma.invoice.findUnique({ where: { loanId }, select: { id: true, number: true, loan: { select: { disbursedAt: true } } } });
  return inv ? { number: formatInvoiceNumber(inv.number), date: inv.loan.disbursedAt, viewUrl: invoiceViewUrl(inv.id, 1) } : null;
}

/** GET /api/admin/loans/:id/invoice — the invoice for this application (link valid 1 day). */
export const GET = withRoles(ROLES, async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const v = await view(id);
  if (!v) return NextResponse.json({ error: 'No invoice for this application yet.' }, { status: 404 });
  return NextResponse.json({ success: true, data: v });
});

/**
 * POST /api/admin/loans/:id/invoice — issue the invoice for an application approved
 * before invoices existed (or if issuing failed at approval). Never issues twice.
 */
export const POST = withRoles(['super_admin', 'finance_admin'], async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const loan = await prisma.loan.findUnique({ where: { id }, select: { status: true, chassisNumber: true } });
  if (!loan) return NextResponse.json({ error: 'Application not found' }, { status: 404 });
  if (!['approved', 'active', 'completed'].includes(loan.status)) {
    return NextResponse.json({ error: 'The invoice is issued when the application is approved.' }, { status: 409 });
  }
  try {
    await issueInvoice(id, ctx.user.sub);
    return NextResponse.json({ success: true, data: await view(id) });
  } catch (err) {
    const error = err as Error;
    logger.error({ error: error.message, loanId: id }, 'Issuing invoice failed');
    return NextResponse.json({ error: `Could not issue the invoice: ${error.message}` }, { status: 500 });
  }
});
