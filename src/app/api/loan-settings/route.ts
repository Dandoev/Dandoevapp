import { NextResponse } from 'next/server';
import { getLoanTerms } from '@/lib/loan-settings';

/**
 * GET /api/loan-settings — the current plan terms (public: shown on bike pages and in the app).
 */
export async function GET() {
  const terms = await getLoanTerms();
  return NextResponse.json(
    { success: true, data: terms },
    { headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' } }
  );
}
