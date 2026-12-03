import { NextResponse } from 'next/server';

/**
 * POST /api/webhooks/kyc — DISABLED.
 *
 * This was a placeholder for a fictional KYC provider. It never verified its
 * signature, so anyone could mark any customer as KYC-verified. Identity is now
 * verified through providers with signed webhooks:
 *   Level 1 BVN   → Mono            (/api/kyc/bvn/*)
 *   Level 2 NIN   → Smile ID        (/api/webhooks/smileid)
 *   Level 3 address → YouVerify     (/api/webhooks/youverify)
 */
export async function POST() {
  return NextResponse.json({ error: 'This endpoint has been retired.' }, { status: 410 });
}
