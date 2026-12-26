import { NextResponse } from 'next/server';
import { debitBankOptions } from '@/lib/direct-debit';

export const dynamic = 'force-dynamic';

/**
 * GET /api/direct-debit/banks — the banks to choose from, for riders who opened the texted link
 * (no sign-in there). Nothing personal in it.
 */
export async function GET() {
  return NextResponse.json({ success: true, data: { banks: (await debitBankOptions()) ?? [] } });
}
