import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { paymentCalendar } from '@/lib/repayment-calendar';

/** GET /api/repayments/calendar?month=YYYY-MM: the signed-in customer's payment calendar (same as the admin sees). */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const data = await paymentCalendar(ctx.user.sub, { month: req.nextUrl.searchParams.get('month') });
  return NextResponse.json({ success: true, data });
});
