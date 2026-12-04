import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { getKycProgress } from '@/lib/kyc-levels';
import { kycLimitsFor } from '@/lib/kyc-limits';
import logger from '@/lib/logger';

/**
 * GET /api/kyc/status
 * Where the customer is in their KYC verification (details, work, selfie & NIN,
 * BVN, and proof of address — all in one flat checklist, no levels).
 */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  try {
    const progress = await getKycProgress(ctx.user.sub);
    return NextResponse.json({ success: true, data: { ...progress, limits: await kycLimitsFor(ctx.user.sub, progress) } });
  } catch (error: any) {
    logger.error({ error: error.message, userId: ctx.user.sub }, 'Failed to load KYC status');
    return NextResponse.json({ error: 'Failed to load verification status' }, { status: 500 });
  }
});
