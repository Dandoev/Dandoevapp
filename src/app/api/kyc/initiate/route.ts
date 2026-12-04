import { NextResponse } from 'next/server';

/**
 * POST /api/kyc/initiate — DISABLED.
 *
 * This created sessions with a fictional "MockIdentity" provider and saved fake
 * document links. KYC now runs through /api/kyc/status and the real providers
 * (Mono for BVN, Smile ID for NIN and selfie, Bytid for the live selfie fallback and proof of address).
 */
export async function POST() {
  return NextResponse.json({ error: 'This endpoint has been retired. Use the identity verification steps instead.' }, { status: 410 });
}
