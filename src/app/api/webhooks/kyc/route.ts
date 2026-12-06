import { NextResponse } from 'next/server';

/**
 * POST /api/webhooks/kyc — DISABLED.
 * All KYC webhooks now arrive via /api/webhooks/mono (signed with MONO_WEBHOOK_SECRET).
 */
export async function POST() {
  return NextResponse.json({ error: 'This endpoint has been retired.' }, { status: 410 });
}
