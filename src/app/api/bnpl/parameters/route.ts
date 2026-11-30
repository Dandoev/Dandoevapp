import { NextResponse } from 'next/server';
import { getSystemParameters } from '@/lib/system-parameters';

export async function GET() {
  try {
    const { monthlyInterestPercent, maxTenureMonths } = await getSystemParameters();
    return NextResponse.json({ success: true, data: { monthlyInterestPercent, maxTenureMonths } });
  } catch {
    return NextResponse.json({ error: 'BNPL terms are temporarily unavailable' }, { status: 503 });
  }
}
