import { NextResponse } from 'next/server';

/**
 * POST /api/kyc/initiate — DISABLED.
 * KYC now runs exclusively through Mono (/api/kyc/bvn/*, /api/kyc/level1, /api/kyc/mono/liveness, /api/kyc/address).
 */
export async function POST() {
  return NextResponse.json({ error: 'This endpoint has been retired. Use the Mono verification steps instead.' }, { status: 410 });
}
