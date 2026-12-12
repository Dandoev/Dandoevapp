import { NextResponse } from 'next/server';

/** One CSV cell: quoted, and never read by a spreadsheet as a formula. */
export const csvCell = (v: unknown) => {
  const s = String(v ?? '');
  return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`;
};

/** A CSV download (with a BOM so Excel reads ₦ and names correctly). Each section: an optional title, a header row, rows. */
export function csvResponse(file: string, sections: { title?: string; header: string[]; rows: unknown[][] }[]) {
  const lines: string[] = [];
  for (const s of sections) {
    if (lines.length) lines.push('');
    if (s.title) lines.push(csvCell(s.title));
    lines.push(s.header.map(csvCell).join(','));
    for (const r of s.rows) lines.push(r.map(csvCell).join(','));
  }
  return new NextResponse(`﻿${lines.join('\r\n')}`, {
    headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file}"` },
  });
}
