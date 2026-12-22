import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import { feeSettingsSchema, getFeeSettings, quoteFee, saveFeeSettings, sendForTransferIn, DEFAULT_FEES } from '@/lib/fees';

const examples = (s: Awaited<ReturnType<typeof getFeeSettings>>) => [
  ...([
    ['Withdraw ₦5,000', 'payout', 5000], ['Withdraw ₦100,000', 'payout', 100_000], ['Card top-up ₦5,000', 'card', 5000],
  ] as const).map(([label, kind, amount]) => ({ label, ...quoteFee(kind, amount, s) })),
  // Bank transfers in: the customer sends amount + the range's charge.
  ...[1000, 5000, 10_000, 50_000].map((want) => {
    const { send } = sendForTransferIn(want, s);
    return { label: `Bank transfer: ₦${want.toLocaleString('en-NG')} to the wallet (sends ₦${send.toLocaleString('en-NG')})`, ...quoteFee('transfer_in', send, s) };
  }),
];

/** GET: the transaction-charge settings, Paystack's defaults and worked examples. */
export const GET = withRoles(['super_admin', 'finance_admin'], async () => {
  const s = await getFeeSettings();
  return NextResponse.json({ success: true, data: { settings: s, defaults: DEFAULT_FEES, examples: examples(s) } });
});

/** PUT: change them (super admin). */
export const PUT = withRoles(['super_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const parsed = feeSettingsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the values.' }, { status: 400 });
  const s = await saveFeeSettings(parsed.data);
  await prisma.auditLog.create({ data: { userId: ctx.user.sub, action: 'transaction_fees_changed', resource: 'system_config', resourceId: 'transaction_fees',
    details: `Transaction charges ${s.enabled ? `on: Paystack's fee × ${s.multiplier}; bank transfers in: ${s.transferInBands.map((b) => `${b.upTo ? `up to ₦${b.upTo}` : 'above'} ₦${b.charge}`).join(', ')}` : 'off'}.` } }).catch(() => null);
  return NextResponse.json({ success: true, data: { settings: s, examples: examples(s) } });
});
