import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { cancelBatch } from '@/lib/customer-credits';

/** DELETE /api/admin/money/credits/:id: cancel a dated payment that hasn't been sent. */
export const DELETE = withRoles(['super_admin', 'finance_admin'], async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  try {
    const b = await cancelBatch(id);
    if (!b) return NextResponse.json({ error: 'Not found.' }, { status: 404 });
    await prisma.auditLog.create({ data: { userId: ctx.user.sub, action: 'customer_credit_cancelled', resource: 'customer_credit', resourceId: id, details: `Cancelled ${b.kind} of ₦${b.amount} set for ${b.sendOn}.` } }).catch(() => null);
    return NextResponse.json({ success: true, data: b });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 409 });
  }
});
