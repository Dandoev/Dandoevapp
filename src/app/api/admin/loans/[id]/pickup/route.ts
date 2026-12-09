import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import prisma from '@/lib/prisma';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { getPickup, pickupWhen, setPickup } from '@/lib/pickup';

const schema = z.object({
  at: z.string().datetime({ offset: true }),
  place: z.string().trim().max(200).optional(),
  note: z.string().trim().max(300).optional(),
});

/** PUT /api/admin/loans/[id]/pickup: set or move the pickup appointment; the rider is told. */
export const PUT = withRoles(['super_admin', 'finance_admin', 'operations_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the date' }, { status: 400 });
  if (Date.parse(parsed.data.at) < Date.now() - 60 * 60_000) return NextResponse.json({ error: 'The pickup date is in the past.' }, { status: 400 });
  const loan = await prisma.loan.findUnique({ where: { id }, select: { status: true, disbursedAt: true } });
  if (!loan) return NextResponse.json({ error: 'Application not found' }, { status: 404 });
  if (loan.status !== 'approved' || loan.disbursedAt) return NextResponse.json({ error: 'Only an approved plan waiting for pickup can be rescheduled.' }, { status: 409 });

  const before = await getPickup(id);
  const p = await setPickup(id, parsed.data, ctx.user.sub, before ? 'moved' : 'set');
  await prisma.auditLog.create({
    data: { userId: ctx.user.sub, action: 'pickup_scheduled', resource: 'loan', resourceId: id,
      details: `Pickup ${before ? `moved from ${pickupWhen(before.at)} to` : 'set for'} ${pickupWhen(p.at)}${p.place ? ` at ${p.place}` : ''}. Rider told.` },
  });
  return NextResponse.json({ success: true, pickup: p });
});
