import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { getKycProgress } from '@/lib/kyc-levels';
import logger from '@/lib/logger';

/**
 * GET /api/kyc/status
 * Where the customer is in the verification journey:
 * rider verification → Level 1 (BVN) → Level 2 (NIN, ID, selfie) → Level 3 (proof of address).
 */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  try {
    return NextResponse.json({ success: true, data: await getKycProgress(ctx.user.sub) });
  } catch (error: any) {
    logger.error({ error: error.message, userId: ctx.user.sub }, 'Failed to load KYC status');
    return NextResponse.json({ error: 'Failed to load verification status' }, { status: 500 });
  }
});
