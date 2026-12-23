// Shared handler: used by /api/wallet/fee/route.ts (main app, Supabase session)
// and by the rider API (/api/rider/…, rider session) with the same rules.
import { NextRequest, NextResponse } from 'next/server';

import { feeFor, getFeeSettings, sendForTransferIn, transferInRanges, type FeeKind } from '@/lib/fees';

const KINDS: FeeKind[] = ['card', 'transfer_in', 'payout'];

/**
 * GET /api/wallet/fee?kind=card|transfer_in|payout&amount=5000 — the transaction charge, to show before paying.
 * For transfer_in, `amount` is what the customer wants in their wallet: `send` is what to transfer
 * (the charge for its range is added on top), `charge` that charge, and `ranges` every range.
 */
export const walletFeeGet = (async (req: NextRequest) => {
  const q = new URL(req.url).searchParams;
  const kind = q.get('kind') as FeeKind;
  const amount = Number(q.get('amount'));
  if (!KINDS.includes(kind) || !(amount > 0) || amount > 50_000_000) return NextResponse.json({ error: 'kind and amount are needed' }, { status: 400 });
  if (kind === 'transfer_in') {
    const s = await getFeeSettings();
    const { send, charge } = sendForTransferIn(amount, s);
    return NextResponse.json({ success: true, data: { kind, amount, charge, send, ranges: transferInRanges(s) } });
  }
  const { charge } = await feeFor(kind, amount);
  return NextResponse.json({ success: true, data: { kind, amount, charge } });
});
