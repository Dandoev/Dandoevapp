// Shared handler: used by /api/wallet/funding-account/route.ts (main app, Supabase session)
// and by the rider API (/api/rider/…, rider session) with the same rules.
import { NextRequest, NextResponse } from 'next/server';
import { type ApiContext } from '@/lib/api-handler';
import { FundingAccountError, ensureFundingAccount } from '@/lib/funding-account';

/**
 * GET /api/wallet/funding-account
 * The customer's own bank account number for topping up their wallet by
 * transfer (a Paystack dedicated virtual account). Normally created at sign-up
 * (see lib/funding-account.ts); created here if that didn't happen.
 *
 * Returns 503 { available: false } if dedicated accounts aren't enabled on
 * the Paystack business, so the app can offer card top-up only.
 */
export const fundingAccountGet = (async (_req: NextRequest, ctx: ApiContext) => {
  try {
    const account = await ensureFundingAccount(ctx.user.sub);
    return NextResponse.json({ success: true, data: { available: true, ...account } });
  } catch (error) {
    if (error instanceof FundingAccountError) {
      if (error.reason === 'not_found') return NextResponse.json({ error: 'User not found' }, { status: 404 });
      if (error.reason === 'needs_phone') return NextResponse.json({ error: error.message, available: false, needsPhone: true }, { status: 409 });
    }
    return NextResponse.json({ error: 'Bank transfer top-up is not available right now.', available: false }, { status: 503 });
  }
});
