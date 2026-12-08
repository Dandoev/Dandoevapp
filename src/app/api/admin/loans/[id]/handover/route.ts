import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import { bikeDetails, cancelHandoverCode, createHandoverCode, handoverStatus, HandoverError } from '@/lib/handover';

const ROLES = ['super_admin', 'finance_admin', 'operations_admin'];

/** GET: the bike's numbers, any open code, and the handover record once confirmed. */
export const GET = withRoles(ROLES, async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const loan = await prisma.loan.findUnique({
    where: { id },
    select: {
      id: true, userId: true, status: true, disbursedAt: true,
      chassisNumber: true, bikeSerialNumber: true, batteryNumber1: true, batteryNumber2: true, chargerNumber: true, imeiNumber: true,
      bike: { select: { name: true, brand: true, images: true } },
      user: { select: { firstName: true, lastName: true, phone: true } },
    },
  });
  if (!loan) return NextResponse.json({ error: 'Application not found' }, { status: 404 });
  const status = await handoverStatus(id);
  return NextResponse.json({ details: bikeDetails(loan), disbursedAt: loan.disbursedAt, ...status });
});

/** POST: make a new one-time QR + 6-digit code (cancels any open one). */
export const POST = withRoles(ROLES, async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  try {
    return NextResponse.json(await createHandoverCode(id, ctx.user.sub));
  } catch (e) {
    if (e instanceof HandoverError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
});

/** DELETE: cancel the open code. */
export const DELETE = withRoles(ROLES, async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  await cancelHandoverCode(id);
  return NextResponse.json({ success: true });
});
