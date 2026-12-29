import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import { planSavingsDays } from '@/lib/plan-savings';
import { goalSavingsDays } from '@/lib/savings-goals';

/**
 * GET /api/wallet/savings/days?month=YYYY-MM[&goal=<id>]
 * Each day's savings collection for one month (defaults to the current month),
 * for the savings calendar. Days with no record are not returned.
 * With `goal`: the days of a savings plan they started themselves; without: their bike plan's.
 */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const query = new URL(req.url).searchParams;
  const param = query.get('month');
  const now = new Date();
  const [y, m] = param && /^\d{4}-\d{2}$/.test(param) ? param.split('-').map(Number) : [now.getUTCFullYear(), now.getUTCMonth() + 1];
  if (m < 1 || m > 12) return NextResponse.json({ error: 'Invalid month' }, { status: 400 });

  const start = new Date(Date.UTC(y, m - 1, 1));
  const end = new Date(Date.UTC(y, m, 1));

  const month = `${y}-${String(m).padStart(2, '0')}`;

  const goalId = query.get('goal');
  if (goalId) {
    const goal = await goalSavingsDays(ctx.user.sub, goalId, start, end);
    if (!goal) return NextResponse.json({ error: 'Savings plan not found' }, { status: 404 });
    return NextResponse.json({ success: true, data: { month, ...goal } });
  }

  const [days, range] = await Promise.all([
    prisma.dailySaving.findMany({
      where: { userId: ctx.user.sub, date: { gte: start, lt: end } },
      orderBy: { date: 'asc' },
      select: { date: true, status: true, amount: true },
    }),
    prisma.dailySaving.aggregate({ where: { userId: ctx.user.sub }, _min: { date: true }, _max: { date: true } }),
  ]);

  // Newer plans save inside each payment and have no daily records: use the payment days.
  if (!range._min.date) {
    const plan = await planSavingsDays(ctx.user.sub, start, end);
    if (plan) return NextResponse.json({ success: true, data: { month, ...plan } });
  }

  return NextResponse.json({
    success: true,
    data: {
      month,
      days: days.map((d) => ({ date: d.date.toISOString().slice(0, 10), status: d.status, amount: Number(d.amount) })),
      // Lets the app stop the month arrows at the first and last scheduled day.
      firstDay: range._min.date?.toISOString().slice(0, 10) ?? null,
      lastDay: range._max.date?.toISOString().slice(0, 10) ?? null,
    },
  });
});
