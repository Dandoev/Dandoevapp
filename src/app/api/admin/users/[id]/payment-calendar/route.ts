import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { paymentCalendar } from '@/lib/repayment-calendar';

/** GET /api/admin/users/:id/payment-calendar?month=YYYY-MM&loanId=…: the customer's payment calendar, exactly as their app shows it. */
export const GET = withRoles(['super_admin', 'finance_admin', 'operations_admin', 'compliance_officer'], async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const sp = req.nextUrl.searchParams;
  const data = await paymentCalendar(id, { month: sp.get('month'), loanId: sp.get('loanId') ?? undefined });
  return NextResponse.json({ success: true, data });
});
