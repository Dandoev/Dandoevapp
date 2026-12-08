import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, getClientIp, type ApiContext } from '@/lib/api-handler';
import { STAFF_ROLES } from '@/lib/admin-access';
import { RoleError, deleteRole, listRoles, membersMap, saveRole } from '@/lib/staff-access';
import prisma from '@/lib/prisma';

const live = { NOT: { email: { endsWith: '@deleted.invalid' } } };

/** GET /api/admin/staff/roles — every role, what it sees, and how many staff are on it. */
export const GET = withRoles(['super_admin'], async () => {
  const [roles, members, counts] = await Promise.all([
    listRoles(),
    membersMap(),
    prisma.user.groupBy({ by: ['role'], where: { ...live, role: { in: STAFF_ROLES } }, _count: { _all: true } }),
  ]);
  const customCount = (key: string) => Object.values(members).filter((k) => k === key).length;
  const builtInCount = (key: string) =>
    (counts.find((c) => c.role === key)?._count._all ?? 0) - Object.entries(members).filter(([, k]) => roles.find((r) => r.key === k)?.base === key).length;
  return NextResponse.json({
    success: true,
    data: roles.map((r) => ({ ...r, staffCount: r.builtIn ? Math.max(0, builtInCount(r.key)) : customCount(r.key) })),
  });
});

const schema = z.object({
  key: z.string().max(80).optional(),
  name: z.string().trim().min(2).max(40),
  description: z.string().max(300).optional(),
  base: z.enum(['finance_admin', 'compliance_officer', 'operations_admin']).optional(),
  sections: z.array(z.string()).max(40),
});

/** POST /api/admin/staff/roles — create a role (no key) or change one. */
export const POST = withRoles(['super_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the role details.' }, { status: 400 });
  try {
    const role = await saveRole(parsed.data, ctx.user.sub);
    await prisma.auditLog.create({
      data: {
        userId: ctx.user.sub, action: parsed.data.key ? 'staff_role_edited' : 'staff_role_created', resource: 'staff_role', resourceId: role.key,
        ipAddress: getClientIp(req), details: `${role.name}: sees ${role.sections.join(', ')}.`,
      },
    }).catch(() => null);
    return NextResponse.json({ success: true, data: role });
  } catch (e) {
    if (e instanceof RoleError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
});

/** DELETE /api/admin/staff/roles?key=… — delete a custom role nobody is on. */
export const DELETE = withRoles(['super_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const key = req.nextUrl.searchParams.get('key') || '';
  try {
    await deleteRole(key, ctx.user.sub);
    await prisma.auditLog.create({
      data: { userId: ctx.user.sub, action: 'staff_role_deleted', resource: 'staff_role', resourceId: key, ipAddress: getClientIp(req), details: `Role ${key} deleted.` },
    }).catch(() => null);
    return NextResponse.json({ success: true });
  } catch (e) {
    if (e instanceof RoleError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
});
