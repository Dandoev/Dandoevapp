import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { STAFF_ROLES } from '@/lib/admin-access';
import { roleOf } from '@/lib/staff-access';

/** GET /api/admin/staff/access — the signed-in staff member's role and the sections it sees. */
export const GET = withRoles(STAFF_ROLES, async (_req: NextRequest, ctx: ApiContext) => {
  const role = await roleOf(ctx.user.sub, ctx.user.role);
  return NextResponse.json({ success: true, data: role });
});
