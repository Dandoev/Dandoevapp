import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, getClientIp, type ApiContext } from '@/lib/api-handler';
import { AccountActionError, deleteCustomerAccount, previewAccountAction, resetCustomerKyc } from '@/lib/account-admin';
import logger from '@/lib/logger';

const ROLES = ['super_admin', 'operations_admin'];
const actionSchema = z.enum(['reset_kyc', 'delete']);

/** GET /api/admin/users/:id/account-actions?action=reset_kyc|delete — what it would do and what blocks it. */
export const GET = withRoles(ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const action = actionSchema.safeParse(req.nextUrl.searchParams.get('action'));
  if (!action.success) return NextResponse.json({ error: 'Choose reset_kyc or delete.' }, { status: 400 });
  const preview = await previewAccountAction(id, action.data, ctx.user.role);
  if (!preview) return NextResponse.json({ error: 'Customer not found' }, { status: 404 });
  return NextResponse.json({ success: true, data: preview });
});

const bodySchema = z.object({
  action: actionSchema,
  reason: z.string().trim().min(5, 'Give a short reason (it goes in the audit log).').max(300),
  /** Delete: the customer agreed their debt is paid from the wallet and the rest refunded to their bank. */
  confirmMoney: z.boolean().optional(),
});

/** POST /api/admin/users/:id/account-actions { action, reason, confirmMoney? } — reset the customer's KYC or delete their account. */
export const POST = withRoles(ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the request.' }, { status: 400 });
  if (id === ctx.user.sub) return NextResponse.json({ error: "You can't do this to your own account." }, { status: 400 });

  const actor = { id: ctx.user.sub, role: ctx.user.role, ip: getClientIp(req), ua: req.headers.get('user-agent') };
  try {
    const result = parsed.data.action === 'delete'
      ? await deleteCustomerAccount(id, actor, parsed.data.reason, parsed.data.confirmMoney === true)
      : await resetCustomerKyc(id, actor, parsed.data.reason);
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    if (error instanceof AccountActionError) return NextResponse.json({ error: error.message }, { status: error.status });
    logger.error({ error: (error as Error).message, userId: id, action: parsed.data.action }, 'Account action failed');
    return NextResponse.json({ error: `It did not finish: ${(error as Error).message}` }, { status: 500 });
  }
});
