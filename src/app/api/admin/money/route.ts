import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { moneyOverview } from '@/lib/admin-money';
import { csvResponse } from '@/lib/csv';
import logger from '@/lib/logger';

const day = (iso: string) => new Date(iso).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' });

/** GET /api/admin/money?from=YYYY-MM-DD&to=YYYY-MM-DD&format=csv: money received, fees, payouts, expenses and wallet balances. */
export const GET = withRoles(['super_admin', 'finance_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const p = req.nextUrl.searchParams;
  try {
    const data = await moneyOverview(p.get('from'), p.get('to'));
    if (p.get('format') !== 'csv') return NextResponse.json({ success: true, data });

    const t = data.totals;
    const period = `${data.period.from ?? 'start'} to ${data.period.to ?? new Date().toISOString().slice(0, 10)}`;
    return csvResponse(`dandoev-money-${period.replace(/ /g, '-')}.csv`, [
      {
        title: `DandoEv money breakdown, ${period}`,
        header: ['Item', 'Amount (₦)'],
        rows: [
          ['Money received (all payments)', t.received],
          ...data.byPurpose.map((b) => [`  of which ${b.label} (${b.count})`, b.amount]),
          ['Paystack fees', -t.paystackFees],
          ['Paid out to customers (withdrawals, refunds)', -t.paidOut],
          ['Expenses recorded', -t.expenses],
          ['Net', t.net],
          ['', ''],
          ['Customer money in wallets now (main)', t.walletMain],
          ['Customer savings locked now (with a bike plan)', t.walletLocked],
          ["Customers' own savings plans now", t.savingsPlans],
          ['Paid from wallets towards instalments', t.paidFromWallets],
        ],
      },
      {
        title: 'Payments received',
        header: ['Date', 'Customer', 'Phone', 'What for', 'Amount (₦)', 'Paystack fee (₦)', 'Paid by', 'Payer bank', 'Payer account', 'Method', 'Narration', 'Reference'],
        rows: data.payments.map((x) => [day(x.date), x.customer, x.phone, x.purposeLabel, x.amount, x.fee ?? '', x.payer.name, x.payer.bank, x.payer.account, x.payer.method, x.payer.narration, x.reference]),
      },
      {
        title: 'Paid out',
        header: ['Date', 'Customer', 'What', 'Amount (₦)', 'Status', 'To', 'Reference'],
        rows: data.payouts.map((x) => [day(x.date), x.customer, x.what, x.amount, x.status, x.to, x.reference]),
      },
      {
        title: 'Expenses',
        header: ['Date', 'Category', 'Description', 'Paid to', 'Amount (₦)', 'Recorded by'],
        rows: data.expenses.map((e) => [e.date, e.category, e.description, e.paidTo, e.amount, e.recordedBy]),
      },
      {
        title: 'Wallet balances now',
        header: ['Customer', 'Phone', 'Main wallet (₦)', 'Locked savings (₦)'],
        rows: data.wallets.map((w) => [w.customer, w.phone, w.main, w.locked]),
      },
    ]);
  } catch (error) {
    logger.error({ error: (error as Error).message, requestId: ctx.requestId }, 'Money overview failed');
    return NextResponse.json({ error: 'Could not load the money breakdown.' }, { status: 500 });
  }
});
