import { NextResponse } from 'next/server';
import { withRoles } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const roles = ['super_admin', 'operations_admin', 'fleet_manager', 'finance_admin', 'credit_underwriter'];

export const GET = withRoles(roles, async () => {
  try {
    const [orders, loans, inventory, soldOrders, assignedUnits, preorderOrders] = await Promise.all([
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
      prisma.bike.aggregate({ _sum: { stockQuantity: true } }),
      prisma.order.findMany({
        where: {
          isPreorder: false,
          status: { in: ['confirmed', 'processing', 'shipped', 'delivered'] },
          user: { email: { not: { endsWith: '@demo.com' } } },
        },
        select: { quantity: true, items: { select: { quantity: true, bikeId: true } } },
      }),
      prisma.loan.count({
        where: {
          status: { in: ['approved', 'active', 'completed'] },
          bikeSerialNumber: { not: null },
          user: { email: { not: { endsWith: '@demo.com' } } },
        },
      }),
      prisma.order.findMany({
        where: {
          isPreorder: true,
          status: { not: 'cancelled' },
          user: { email: { not: { endsWith: '@demo.com' } } },
        },
        select: { quantity: true, items: { select: { quantity: true, bikeId: true } } },
      }),
    ]);
    const bikeUnits = (rows: typeof soldOrders) => rows.reduce((sum, order) => sum + (
      order.items.length
        ? order.items.reduce((itemTotal, item) => itemTotal + (item.bikeId ? item.quantity : 0), 0)
        : order.quantity
    ), 0);
    return NextResponse.json({ success: true, data: {
      orders: orders
        .filter((order) => order.bike || order.items.some((item) => item.bike))
        .map((order) => ({
          ...order,
          quantity: order.items.length
            ? order.items.reduce((total, item) => total + (item.bike ? item.quantity : 0), 0)
            : order.quantity,
        })),
      loans,
      summary: {
        totalStock: Number(inventory._sum.stockQuantity || 0),
        soldOutright: bikeUnits(soldOrders),
        assigned: assignedUnits,
        preordered: bikeUnits(preorderOrders),
      },
    } });
  } catch (error) {
    logger.error({ error }, 'Failed to load fleet sales and assignment records');
    return NextResponse.json({ error: 'Unable to load fleet records' }, { status: 500 });
  }
});
