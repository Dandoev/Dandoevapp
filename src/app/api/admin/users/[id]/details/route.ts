import { NextRequest, NextResponse } from 'next/server';
import { withRoles, getClientIp, type ApiContext } from '@/lib/api-handler';
import { ACCOUNT_ACTION_ROLES } from '@/lib/admin-access';
import { CustomerDetailsError, customerDetailsSchema, editCustomerDetails, getCustomerDetails } from '@/lib/customer-details';
import { NameChangeError } from '@/lib/name-change';

const refused = (error: unknown) => {
  if (error instanceof CustomerDetailsError || error instanceof NameChangeError) return NextResponse.json({ error: error.message }, { status: error.status });
  throw error;
};

/** GET /api/admin/users/:id/details — the customer's details now, and the names on their NIN / BVN records to compare. */
export const GET = withRoles(ACCOUNT_ACTION_ROLES, async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  try {
    return NextResponse.json({ success: true, data: await getCustomerDetails(id) });
  } catch (error) { return refused(error); }
});

/** PATCH /api/admin/users/:id/details { name?, phone?, email?, dateOfBirth?, address?, reason } — only what is sent is changed. */
export const PATCH = withRoles(ACCOUNT_ACTION_ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const parsed = customerDetailsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the request.' }, { status: 400 });
  try {
    await editCustomerDetails(id, parsed.data, { id: ctx.user.sub, ip: getClientIp(req), ua: req.headers.get('user-agent') });
    return NextResponse.json({ success: true });
  } catch (error) { return refused(error); }
});
