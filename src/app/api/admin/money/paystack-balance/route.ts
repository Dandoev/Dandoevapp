import { NextRequest, NextResponse } from 'next/server';
import { withRoles, getClientIp, type ApiContext } from '@/lib/api-handler';
import { payoutSetupSchema, payoutStatus, savePayoutSetup } from '@/lib/paystack-balance';
import prisma from '@/lib/prisma';

const ROLES = ['super_admin', 'finance_admin'];

/** GET /api/admin/money/paystack-balance: the Paystack balance withdrawals are paid from, and how to top it up. */
export const GET = withRoles(ROLES, async () => {
  return NextResponse.json({ success: true, data: await payoutStatus() });
});

/** PUT /api/admin/money/paystack-balance { bankName, accountNumber, accountName, lowAt }: the top-up account and warning level. */
export const PUT = withRoles(ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const parsed = payoutSetupSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the details.' }, { status: 400 });
  await savePayoutSetup(parsed.data);
  await prisma.auditLog.create({
    data: {
      userId: ctx.user.sub, action: 'paystack_payout_setup_updated', resource: 'system_config', resourceId: 'paystack_payout_setup',
      details: `Paystack top-up account ${parsed.data.accountNumber ? `••${parsed.data.accountNumber.slice(-4)}` : '(none)'}, warn below ₦${parsed.data.lowAt.toLocaleString('en-NG')}.`,
      ipAddress: getClientIp(req), userAgent: req.headers.get('user-agent'),
    },
  }).catch(() => null);
  return NextResponse.json({ success: true, data: await payoutStatus() });
});
