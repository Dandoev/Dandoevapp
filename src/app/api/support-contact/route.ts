import { NextResponse } from 'next/server';
import { getSupportContact } from '@/lib/support-contact';

/** GET /api/support-contact: how customers reach support (public: shown in the app). */
export async function GET() {
  return NextResponse.json(
    { success: true, data: await getSupportContact() },
    { headers: { 'Cache-Control': 'public, max-age=60, stale-while-revalidate=300' } }
  );
}
