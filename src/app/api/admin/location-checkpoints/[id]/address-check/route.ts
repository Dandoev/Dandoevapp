import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { checkApplicationAddress } from '@/lib/address-check';
import prisma from '@/lib/prisma';

/**
 * POST /api/admin/location-checkpoints/[id]/address-check
 * Re-run the "applied from vs stated address" comparison — e.g. after the customer
 * corrected their address, or when the first attempt failed.
 */
export const POST = withRoles(['super_admin', 'compliance_officer', 'finance_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const cp = await prisma.locationCheckpoint.findUnique({ where: { id }, select: { source: true } });
  if (!cp) return NextResponse.json({ error: 'Location not found' }, { status: 404 });
  if (cp.source !== 'loan_application') {
    return NextResponse.json({ error: 'Only application locations are compared with the stated address.' }, { status: 400 });
  }

  const result = await checkApplicationAddress(id);
  const updated = await prisma.locationCheckpoint.findUnique({
    where: { id },
    select: { addressCheck: true, distanceFromStatedKm: true, statedAddress: true, statedPrecision: true, addressCheckedAt: true },
  });
  return NextResponse.json({ success: result !== 'error', data: updated }, { status: result === 'error' ? 502 : 200 });
});
