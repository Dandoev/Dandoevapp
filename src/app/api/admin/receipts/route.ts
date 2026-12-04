import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, withValidation, type ApiContext } from '@/lib/api-handler';
import { issueReceipt, loanPaymentPosition, formatReceiptNumber, parseReceiptNumber, ReceiptError } from '@/lib/receipts';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import type { Prisma } from '@prisma/client';

const ROLES = ['super_admin', 'operations_admin', 'finance_admin'];

/**
 * GET /api/admin/receipts?q=
 * Search receipts by customer name, email or phone, bike name, chassis number or receipt number.
 * Each result shows who owns the bike now and, for BNPL, the live balance.
 */
export const GET = withRoles(ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const q = (new URL(req.url).searchParams.get('q') || '').trim().slice(0, 100);

  const tokens = q.split(/\s+/).filter(Boolean);
  const userMatch: Prisma.UserWhereInput =
    tokens.length > 1
      ? { AND: tokens.map((t) => ({ OR: [{ firstName: { contains: t, mode: 'insensitive' } }, { lastName: { contains: t, mode: 'insensitive' } }] })) }
      : {
          OR: [
            { firstName: { contains: q, mode: 'insensitive' } },
            { lastName: { contains: q, mode: 'insensitive' } },
            { email: { contains: q, mode: 'insensitive' } },
            { phone: { contains: q } },
          ],
        };
  const number = parseReceiptNumber(q);

  const where: Prisma.ReceiptWhereInput = q
    ? {
        OR: [
          { user: userMatch },
          { bikeUnit: { chassisNumber: { contains: q, mode: 'insensitive' } } },
          { bikeUnit: { bike: { name: { contains: q, mode: 'insensitive' } } } },
          ...(number ? [{ number }] : []),
        ],
      }
    : {};

  try {
    const receipts = await prisma.receipt.findMany({
      where,
      orderBy: { issuedAt: 'desc' },
      take: 50,
      include: {
        user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true } },
        bikeUnit: { select: { id: true, chassisNumber: true, status: true, bike: { select: { name: true, brand: true } } } },
        loan: { select: { id: true, status: true, receipts: { where: { status: 'issued', type: 'ownership_transfer' }, select: { id: true } } } },
      },
    });

    const data = await Promise.all(
      receipts.map(async (r) => {
        const transferred = r.type !== 'bnpl_sale' || (r.loan?.receipts.length ?? 0) > 0;
        const position = r.type === 'bnpl_sale' && r.loanId && !transferred ? await loanPaymentPosition(r.loanId).catch(() => null) : null;
        return {
          id: r.id,
          receiptNumber: formatReceiptNumber(r.number),
          type: r.type,
          status: r.status,
          issuedAt: r.issuedAt,
          emailedAt: r.emailedAt,
          emailError: r.emailError,
          voidReason: r.voidReason,
          amountPaid: Number(r.amountPaid),
          totalPrice: Number(r.totalPrice),
          customer: { id: r.user.id, name: `${r.user.firstName} ${r.user.lastName}`.trim(), email: r.user.email, phone: r.user.phone },
          bike: { name: r.bikeUnit.bike.name, brand: r.bikeUnit.bike.brand, chassisNumber: r.bikeUnit.chassisNumber, unitStatus: r.bikeUnit.status },
          loan: r.loan ? { id: r.loan.id, status: r.loan.status } : null,
          owner: r.status === 'voided' ? 'voided' : transferred ? 'customer' : 'dandoev',
          liveBalance: position?.balance ?? null,
          canComplete: !!position?.fullyPaid && r.status === 'issued',
        };
      })
    );
    return NextResponse.json({ success: true, data });
  } catch (error: any) {
    logger.error({ error: error.message, requestId: ctx.requestId }, 'Receipt search failed');
    return NextResponse.json({ error: 'Search failed' }, { status: 500 });
  }
});

const issueSchema = z
  .object({
    type: z.enum(['full_payment', 'bnpl_sale']),
    bikeUnitId: z.string().uuid(),
    orderId: z.string().uuid().optional(),
    loanId: z.string().uuid().optional(),
    paymentReference: z.string().trim().max(100).optional(),
  })
  .refine((d) => (d.type === 'full_payment' ? !!d.orderId : !!d.loanId), {
    message: 'Choose the order (full payment) or BNPL agreement this receipt is for',
  });

/**
 * POST /api/admin/receipts — allocate a bike (by chassis) to a customer and issue their receipt.
 * The receipt is emailed to the customer automatically.
 */
export const POST = withRoles(
  ROLES,
  withValidation(issueSchema, async (req: NextRequest, ctx: ApiContext & { validatedBody: z.infer<typeof issueSchema> }) => {
    const body = ctx.validatedBody;
    try {
      const admin = await prisma.user.findUnique({ where: { id: ctx.user.sub }, select: { firstName: true, lastName: true } });
      const receiptId = await issueReceipt({
        ...body,
        admin: { id: ctx.user.sub, name: admin ? `${admin.firstName} ${admin.lastName}`.trim() : 'DandoEv staff' },
      });
      const receipt = await prisma.receipt.findUnique({ where: { id: receiptId }, select: { number: true, emailedAt: true, emailError: true } });
      return NextResponse.json(
        {
          success: true,
          data: {
            id: receiptId,
            receiptNumber: receipt ? formatReceiptNumber(receipt.number) : null,
            emailed: !!receipt?.emailedAt,
            emailError: receipt?.emailError ?? null,
          },
        },
        { status: 201 }
      );
    } catch (error: any) {
      if (error instanceof ReceiptError) return NextResponse.json({ error: error.message }, { status: error.status });
      logger.error({ error: error.message }, 'Failed to issue receipt');
      return NextResponse.json({ error: 'Failed to issue the receipt' }, { status: 500 });
    }
  })
);
