import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { COLUMNS, rowsFor, type Kind } from '@/lib/admin-records';
import logger from '@/lib/logger';

// Admin → Payments & Records: three records, each viewable and downloadable as CSV.
//   bnpl_payments  statement of every BNPL instalment paid
//   outright       every outright purchase that was paid for
//   bnpl           every BNPL plan that was approved (with its invoice)

const csvCell = (v: unknown) => {
  const s = String(v ?? '');
  // Quote, and stop spreadsheets treating a value as a formula.
  return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

/** GET /api/admin/records?type=bnpl_payments|outright|bnpl&from=YYYY-MM-DD&to=YYYY-MM-DD&q=&format=csv */
export const GET = withRoles(['super_admin', 'finance_admin', 'operations_admin', 'compliance_officer'], async (req: NextRequest, ctx: ApiContext) => {
  const p = req.nextUrl.searchParams;
  const kind = (['bnpl_payments', 'outright', 'bnpl'].includes(p.get('type') ?? '') ? p.get('type') : 'bnpl_payments') as Kind;
  try {
    const { rows, totals } = await rowsFor(kind, p);
    const cols = COLUMNS[kind];
    if (p.get('format') === 'csv') {
      const csv = [cols.map((c) => csvCell(c.label)).join(','), ...rows.map((r) => cols.map((c) => csvCell(r[c.key])).join(','))].join('\r\n');
      const file = `dandoev-${kind.replace('_', '-')}-${p.get('from') || 'all'}-to-${p.get('to') || new Date().toISOString().slice(0, 10)}.csv`;
      return new NextResponse(`﻿${csv}`, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file}"` } });
    }
    return NextResponse.json({ success: true, data: { columns: cols, rows, totals } });
  } catch (error) {
    logger.error({ error: (error as Error).message, kind, requestId: ctx.requestId }, 'Loading records failed');
    return NextResponse.json({ error: 'Could not load these records.' }, { status: 500 });
  }
});
