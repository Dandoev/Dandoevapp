import { NextResponse } from 'next/server';
import { withRoles } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const roles = ['super_admin', 'operations_admin', 'fleet_manager', 'finance_admin', 'credit_underwriter'];

export const GET = withRoles(roles, async () => {
  try {
    const [orders, loans] = await Promise.all([
      prisma.order.findMany({
        where: {
          user: { email: { not: { endsWith: '@demo.com' } } },
          OR: [
            { status: { in: ['confirmed', 'processing', 'shipped', 'delivered'] } },
            { isPreorder: true, status: 'pending' },
          ],
        },
        orderBy: { createdAt: 'desc' },
        take: 300,
        select: {
          id: true, status: true, isPreorder: true, quantity: true, totalAmount: true, createdAt: true,
          user: { select: { firstName: true, lastName: true, email: true } },
          bike: { select: { name: true } },
          items: { select: { quantity: true, bike: { select: { name: true } } } },
        },
      }),
      prisma.loan.findMany({
        where: { status: { in: ['approved', 'active', 'completed'] }, user: { email: { not: { endsWith: '@demo.com' } } } },
        orderBy: { approvedAt: 'desc' },
        take: 300,
        select: {
          id: true, status: true, approvedAt: true, bikeSerialNumber: true,
          user: { select: { firstName: true, lastName: true, email: true } },
          bike: { select: { name: true } },
        },
      }),
    ]);
    return NextResponse.json({ success: true, data: {
      orders: orders.filter((order) => order.bike || order.items.some((item) => item.bike)),
      loans,
    } });
  } catch (error) {
    logger.error({ error }, 'Failed to load fleet sales and assignment records');
    return NextResponse.json({ error: 'Unable to load fleet records' }, { status: 500 });
  }
});
