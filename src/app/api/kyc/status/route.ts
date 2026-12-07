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
    let progress = await getKycProgress(ctx.user.sub);
    // Guarantors became KYC step 6. App builds that know about it send X-Kyc-Steps: 6. Older
    // builds (and the website) add guarantors with the application instead, so for them KYC
    // is complete when only the guarantors are left; POST /api/loans accepts guarantors sent then.
    if (req.headers.get('x-kyc-steps') !== '6' && progress.nextStep === 'guarantors') {
      progress = { ...progress, nextStep: 'complete', kycCompleted: true };
    }
    return NextResponse.json({ success: true, data: { ...progress, limits: await kycLimitsFor(ctx.user.sub, progress) } });
  } catch (error: any) {
    logger.error({ error: error.message, userId: ctx.user.sub }, 'Failed to load KYC status');
    return NextResponse.json({ error: 'Failed to load verification status' }, { status: 500 });
  }
});
