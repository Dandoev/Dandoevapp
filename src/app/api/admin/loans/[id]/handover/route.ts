import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import { bikeDetails, cancelHandoverCode, createHandoverCode, handoverStatus, HandoverError, keepCodeForPrint, updateBikeNumbers } from '@/lib/handover';
import { loanActionSchema } from '@/lib/schemas';
import { getPickup } from '@/lib/pickup';

/** Same rules as the numbers entered on approval. */
const numbersSchema = loanActionSchema.shape.hardware.unwrap();

const ROLES = ['super_admin', 'finance_admin', 'operations_admin'];

/** GET: the bike's numbers, any open code (renewed every few minutes), and the handover record once confirmed. */
export const GET = withRoles(ROLES, async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const loan = await prisma.loan.findUnique({
    where: { id },
    select: {
      id: true, userId: true, status: true, disbursedAt: true, bikeId: true, bikeColor: true,
      chassisNumber: true, bikeSerialNumber: true, batteryNumber1: true, batteryNumber2: true, chargerNumber: true, imeiNumber: true,
      bike: { select: { name: true, brand: true, images: true } },
      user: { select: { firstName: true, lastName: true, phone: true } },
    },
  });
  if (!loan) return NextResponse.json({ error: 'Application not found' }, { status: 404 });
  const [status, pickup, units] = await Promise.all([
    handoverStatus(id),
    getPickup(id),
    // Bikes of this model in the stock register, to assign one on the day.
    prisma.bikeUnit.findMany({ where: { bikeId: loan.bikeId, status: 'in_stock' }, select: { id: true, chassisNumber: true, motorNumber: true, batterySerial: true, color: true }, orderBy: { createdAt: 'asc' }, take: 50 }),
  ]);
  return NextResponse.json({ details: bikeDetails(loan), disbursedAt: loan.disbursedAt, bikeColor: loan.bikeColor, pickup, units, ...status });
});

/** POST: make a new one-time QR + 6-digit code (cancels any open one). ?print=1 keeps the open code as it is, for the printed sheet. */
export const POST = withRoles(ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  try {
    if (req.nextUrl.searchParams.get('print') === '1') return NextResponse.json(await keepCodeForPrint(id));
    return NextResponse.json(await createHandoverCode(id, ctx.user.sub));
  } catch (e) {
    if (e instanceof HandoverError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
});

/** PATCH: add or correct the bike's numbers (IMEI, chassis, batteries…) before the rider confirms pickup. */
export const PATCH = withRoles(ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const parsed = numbersSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the numbers' }, { status: 400 });
  try {
    const r = await updateBikeNumbers(id, ctx.user.sub, parsed.data);
    return NextResponse.json({ success: true, ...r, message: r.changed ? 'Bike numbers saved. The invoice shows them too.' : 'Nothing changed.' });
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
