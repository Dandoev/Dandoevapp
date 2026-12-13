import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { creditsFor } from '@/lib/customer-credits';

/** GET /api/admin/users/:id/credits: what DandoEV has given this customer. */
export const GET = withRoles(['super_admin', 'finance_admin', 'operations_admin'], async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  return NextResponse.json({ success: true, data: await creditsFor(id) });
});
