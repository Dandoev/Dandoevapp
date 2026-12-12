import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { deleteExpense } from '@/lib/admin-money';

/** DELETE /api/admin/money/expenses/:reference: take back an expense recorded by mistake (a reversal is kept). */
export const DELETE = withRoles(['super_admin', 'finance_admin'], async (_req: NextRequest, ctx: ApiContext) => {
  const { reference } = await ctx.params;
  if (!/^expense-[0-9a-f-]{36}$/.test(reference)) return NextResponse.json({ error: 'Expense not found' }, { status: 404 });
  const ok = await deleteExpense(reference, ctx.user.sub);
  return ok ? NextResponse.json({ success: true }) : NextResponse.json({ error: 'Expense not found' }, { status: 404 });
});
