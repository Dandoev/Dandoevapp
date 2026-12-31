import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/**
 * GET /api/admin/receipts/pending
 * Sales waiting for a bike to be allocated and a receipt issued:
 *   - paid outright orders with fewer receipts than bikes ordered
 *   - approved / active BNPL agreements without a sale receipt
 */
export const GET = withRoles(['super_admin', 'operations_admin', 'finance_admin'], async (req: NextRequest, ctx: ApiContext) => {
  try {
    const [orders, loans] = await Promise.all([
      prisma.order.findMany({
        where: { paymentMethod: { not: 'bnpl' }, status: { in: ['confirmed', 'processing'] } },
        orderBy: { createdAt: 'asc' },
        take: 100,
        include: {
          user: { select: { firstName: true, lastName: true, email: true } },
          bike: { select: { id: true, name: true } },
          receipts: { where: { status: 'issued' }, select: { id: true } },
        },
      }),
      prisma.loan.findMany({
        where: { status: { in: ['approved', 'active'] }, receipts: { none: { status: 'issued', type: 'bnpl_sale' } } },
        orderBy: { createdAt: 'asc' },
        take: 100,
        include: {
          user: { select: { id: true, firstName: true, lastName: true, email: true } },
          bike: { select: { id: true, name: true } },
        },
      }),
    ]);

    return NextResponse.json({
      success: true,
      data: {
        orders: orders
          .filter((o) => o.receipts.length < o.quantity)
          .map((o) => ({
            id: o.id,
            customer: `${o.user.firstName} ${o.user.lastName}`.trim(),
            email: o.user.email,
            bike: o.bike,
            quantity: o.quantity,
            bikeColor: o.bikeColor,
            receiptsIssued: o.receipts.length,
            unitPrice: Number(o.unitPrice),
            paymentMethod: o.paymentMethod,
            createdAt: o.createdAt,
          })),
        loans: loans.map((l) => ({
          id: l.id,
          customer: `${l.user.firstName} ${l.user.lastName}`.trim(),
          email: l.user.email,
          bike: l.bike,
          bikeColor: l.bikeColor,
          status: l.status,
          totalRepayable: Number(l.totalRepayable),
          createdAt: l.createdAt,
        })),
      },
    });
  } catch (error: any) {
    logger.error({ error: error.message, requestId: ctx.requestId }, 'Failed to list pending receipts');
    return NextResponse.json({ error: 'Failed to load pending sales' }, { status: 500 });
  }
});
