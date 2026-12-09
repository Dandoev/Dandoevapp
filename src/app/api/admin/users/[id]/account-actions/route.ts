import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, getClientIp, type ApiContext } from '@/lib/api-handler';
import { AccountActionError, deleteCustomerAccount, previewAccountAction, resetCustomerKyc } from '@/lib/account-admin';
import logger from '@/lib/logger';
import { ForceDeleteError, sendForceDeleteCode } from '@/lib/force-delete';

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
  /** Super admin force delete: the 6-digit code sent to them (POST { action: 'force_code' } first). */
  forceCode: z.string().trim().regex(/^[0-9]{6}$/, 'The code is 6 digits').optional(),
  /** Super admin force delete without a code (the code step is switched off for now). */
  force: z.boolean().optional(),
});

/** POST { action: 'force_code' }: send the super admin a code to confirm a force delete. */
const codeSchema = z.object({ action: z.literal('force_code') });

/** POST /api/admin/users/:id/account-actions { action, reason, confirmMoney? } — reset the customer's KYC or delete their account. */
export const POST = withRoles(ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const raw = await req.json().catch(() => null);
  if (codeSchema.safeParse(raw).success) {
    if (ctx.user.role !== 'super_admin') return NextResponse.json({ error: 'Only a super admin can force delete an account.' }, { status: 403 });
    const preview = await previewAccountAction(id, 'delete', ctx.user.role);
    if (!preview) return NextResponse.json({ error: 'Customer not found' }, { status: 404 });
    if (!preview.force.allowed) return NextResponse.json({ error: preview.blockers.join(' ') || 'Nothing to force: delete it normally.' }, { status: 409 });
    try {
      const sentTo = await sendForceDeleteCode(ctx.user.sub, id, preview.user.name);
      return NextResponse.json({ success: true, data: { sentTo } });
    } catch (e) {
      if (e instanceof ForceDeleteError) return NextResponse.json({ error: e.message }, { status: e.status });
      throw e;
    }
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the request.' }, { status: 400 });
  if (id === ctx.user.sub) return NextResponse.json({ error: "You can't do this to your own account." }, { status: 400 });

  const actor = { id: ctx.user.sub, role: ctx.user.role, ip: getClientIp(req), ua: req.headers.get('user-agent') };
  try {
    const result = parsed.data.action === 'delete'
      ? await deleteCustomerAccount(id, actor, parsed.data.reason, parsed.data.confirmMoney === true, parsed.data.forceCode ? { code: parsed.data.forceCode } : parsed.data.force ? {} : undefined)
      : await resetCustomerKyc(id, actor, parsed.data.reason);
    return NextResponse.json({ success: true, data: result });
  } catch (error) {
    if (error instanceof AccountActionError || error instanceof ForceDeleteError) return NextResponse.json({ error: error.message }, { status: error.status });
    logger.error({ error: (error as Error).message, userId: id, action: parsed.data.action }, 'Account action failed');
    return NextResponse.json({ error: `It did not finish: ${(error as Error).message}` }, { status: 500 });
  }
});
