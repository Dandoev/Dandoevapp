import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { walletStatement } from '@/lib/admin-money';
import { csvResponse } from '@/lib/csv';
import logger from '@/lib/logger';

const day = (iso: string) => new Date(iso).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' });

/** GET /api/admin/users/:id/wallet(?format=csv): a customer's wallet balances and every movement, with who paid each top-up. */
export const GET = withRoles(['super_admin', 'finance_admin', 'operations_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  try {
    const data = await walletStatement(id);
    if (!data) return NextResponse.json({ error: 'Customer not found' }, { status: 404 });
    if (req.nextUrl.searchParams.get('format') !== 'csv') return NextResponse.json({ success: true, data });
    const safe = data.customer.name.replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'customer';
    return csvResponse(`dandoev-wallet-${safe}-${new Date().toISOString().slice(0, 10)}.csv`, [
      {
        title: `Wallet statement: ${data.customer.name} (${data.customer.phone ?? ''})`,
        header: ['Item', 'Amount (₦)'],
        rows: [['Balance the customer sees', data.balances.shown], ['Owed: plan payments', data.balances.owed.payments], ['Owed: savings', data.balances.owed.savings], ['Money in the main wallet', data.balances.main], ['Locked savings', data.balances.locked], ['Total money in', data.totals.moneyIn], ['Total money out', data.totals.moneyOut]],
      },
      {
        header: ['Date', 'Wallet', 'Type', 'Details', 'Money in (₦)', 'Money out (₦)', 'Balance after (₦)', 'Paid by', 'Payer bank', 'Payer account', 'Method', 'Narration', 'Paystack fee (₦)', 'Reference'],
        rows: data.entries.map((e) => [day(e.date), e.pot, e.type, e.details, e.moneyIn || '', e.moneyOut || '', e.balanceAfter, e.payer?.name, e.payer?.bank, e.payer?.account, e.payer?.method, e.payer?.narration, e.fee ?? '', e.reference]),
      },
    ]);
  } catch (error) {
    logger.error({ error: (error as Error).message, userId: id, requestId: ctx.requestId }, 'Wallet statement failed');
    return NextResponse.json({ error: 'Could not load this wallet.' }, { status: 500 });
  }
});
