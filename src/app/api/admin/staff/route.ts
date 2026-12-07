import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, getClientIp, type ApiContext } from '@/lib/api-handler';
import { supabaseAdmin } from '@/lib/supabase';

import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

// Admin → Settings → Staff & roles (super admin only): who works in the dashboard and
// what they can see. A role is kept in two places: the database and the login
// (Supabase app_metadata.role, which the dashboard checks); both are updated.

const live = { NOT: { email: { endsWith: '@deleted.invalid' } } };
const placeholder = (e: string) => /@phone\.dandoev\./.test(e);

/** GET /api/admin/staff — everyone with a staff role. */
export const GET = withRoles(['super_admin'], async () => {
  const staff = await prisma.user.findMany({
    where: { ...live, role: { not: 'customer' } },
    orderBy: [{ role: 'asc' }, { firstName: 'asc' }],
    select: { id: true, firstName: true, lastName: true, email: true, phone: true, role: true, createdAt: true },
  });
  return NextResponse.json({ success: true, data: staff.map((s) => ({ ...s, email: placeholder(s.email) ? null : s.email })) });
});

const bodySchema = z.object({
  /** The person's email or phone number (they must already have a DandoEv account). */
  identifier: z.string().trim().min(5).max(200),
  /** A staff role, or 'customer' to remove their staff access. */
  role: z.enum(['super_admin', 'finance_admin', 'compliance_officer', 'operations_admin', 'customer']),
});

const phoneVariants = (raw: string) => {
  const d = raw.replace(/\D/g, '');
  const local = d.startsWith('234') ? d.slice(3) : d.startsWith('0') ? d.slice(1) : d;
  return local.length === 10 ? [`+234${local}`, `234${local}`, `0${local}`] : [raw.trim()];
};

/** POST /api/admin/staff { identifier, role } — give someone a staff role, change it, or remove it. */
export const POST = withRoles(['super_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Enter their email or phone and a role.' }, { status: 400 });
  const { identifier, role } = parsed.data;

  const user = await prisma.user.findFirst({
    where: { ...live, ...(identifier.includes('@') ? { email: { equals: identifier, mode: 'insensitive' } } : { phone: { in: phoneVariants(identifier) } }) },
    select: { id: true, firstName: true, lastName: true, role: true },
  });
  if (!user) return NextResponse.json({ error: 'No DandoEv account with that email or phone. Ask them to sign up in the app first.' }, { status: 404 });
  if (user.id === ctx.user.sub) return NextResponse.json({ error: "You can't change your own role." }, { status: 400 });
  if (user.role === 'super_admin' && role !== 'super_admin') {
    const supers = await prisma.user.count({ where: { ...live, role: 'super_admin' } });
    if (supers <= 1) return NextResponse.json({ error: 'There must always be at least one super admin.' }, { status: 409 });
  }

  // The login first (that is what the dashboard checks), then the database.
  const { data: authUser, error: getError } = await supabaseAdmin.auth.admin.getUserById(user.id);
  if (getError || !authUser?.user) return NextResponse.json({ error: 'Their login could not be found, so the role was not changed.' }, { status: 502 });
  const { error: updError } = await supabaseAdmin.auth.admin.updateUserById(user.id, { app_metadata: { ...authUser.user.app_metadata, role } });
  if (updError) {
    logger.error({ error: updError.message, userId: user.id }, 'Updating login role failed');
    return NextResponse.json({ error: `The role could not be saved: ${updError.message}` }, { status: 502 });
  }
  await prisma.user.update({ where: { id: user.id }, data: { role: role as never } });
  await prisma.auditLog.create({
    data: {
      userId: ctx.user.sub, action: 'staff_role_changed', resource: 'user', resourceId: user.id, ipAddress: getClientIp(req),
      details: `${user.firstName} ${user.lastName}: ${user.role} → ${role}.`,
    },
  }).catch(() => null);
  return NextResponse.json({ success: true, data: { id: user.id, name: `${user.firstName} ${user.lastName}`.trim(), from: user.role, to: role } });
});
