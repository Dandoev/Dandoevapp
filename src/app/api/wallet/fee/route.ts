import { NextRequest, NextResponse } from 'next/server';
import { withAuth } from '@/lib/api-handler';
import { feeFor, type FeeKind } from '@/lib/fees';

const KINDS: FeeKind[] = ['card', 'transfer_in', 'payout'];

/** GET /api/wallet/fee?kind=card|transfer_in|payout&amount=5000 — the transaction charge, to show before paying. */
export const GET = withAuth(async (req: NextRequest) => {
  const q = new URL(req.url).searchParams;
  const kind = q.get('kind') as FeeKind;
  const amount = Number(q.get('amount'));
  if (!KINDS.includes(kind) || !(amount > 0) || amount > 50_000_000) return NextResponse.json({ error: 'kind and amount are needed' }, { status: 400 });
  const { charge } = await feeFor(kind, amount);
  return NextResponse.json({ success: true, data: { kind, amount, charge } });
});
