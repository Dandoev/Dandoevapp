import { NextRequest, NextResponse } from 'next/server';
import { renderInvoiceHtml, verifyInvoiceToken, type InvoiceSnapshot } from '@/lib/invoices';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limiter';
import prisma from '@/lib/prisma';
import { handoverRecord } from '@/lib/handover';

type Params = { params: Promise<{ id: string }> };

/**
 * GET /api/invoices/:id/view?t=<signed token>
 * The printable invoice (Print / Save as PDF). Opened from the rider's app or the admin
 * with a signed link that lasts 7 days, so it works in any browser without logging in.
 * &pdf=1: the same invoice without the buttons, for the app to turn into a PDF.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const limited = await checkRateLimit(`invoice-view:${ip}`, RATE_LIMITS.API_PUBLIC);
  if (!limited.allowed) return rateLimitResponse(limited);

  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id) || !verifyInvoiceToken(id, req.nextUrl.searchParams.get('t'))) {
    return new NextResponse('This invoice link is not valid or has expired. Open the invoice again from the DandoEv app.', { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
  const invoice = await prisma.invoice.findUnique({ where: { id }, select: { loanId: true, snapshot: true, voidedAt: true, voidReason: true, loan: { select: { disbursedAt: true } } } });
  if (!invoice) return new NextResponse('Invoice not found', { status: 404 });

  // The rider's confirmation in the app (QR or code) is their digital signature.
  const handover = await handoverRecord(invoice.loanId).catch(() => null);
  const html = renderInvoiceHtml(invoice.snapshot as unknown as InvoiceSnapshot, {
    handover,
    pickedUpAt: invoice.loan.disbursedAt,
    forEmail: req.nextUrl.searchParams.get('pdf') === '1',
    voided: invoice.voidedAt ? { at: invoice.voidedAt.toISOString(), reason: invoice.voidReason ?? '' } : undefined,
  });
  return new NextResponse(html, {
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' },
  });
}
