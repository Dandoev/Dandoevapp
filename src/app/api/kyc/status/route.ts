import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { getKycProgress } from '@/lib/kyc-levels';
import { kycLimitsFor } from '@/lib/kyc-limits';
import logger from '@/lib/logger';

/**
 * GET /api/kyc/status
 * Where the customer is in the verification journey, and what their level allows:
 * Level 1 (details, work) → Level 2 (selfie, NIN, BVN) → Level 3 (proof of address).
 * `limits`: { level, limits: [{ level, maxLoan, maxBikes, needs }], current, open: { bikes, amount } }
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
