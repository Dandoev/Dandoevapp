import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, getClientIp, type ApiContext } from '@/lib/api-handler';
import { changeName, NameChangeError, nameSchema } from '@/lib/name-change';
import { ACCOUNT_ACTION_ROLES } from '@/lib/admin-access';
import prisma from '@/lib/prisma';

/** GET /api/admin/users/:id/name — the name now, and the names on their NIN / BVN records to compare. */
export const GET = withRoles(ACCOUNT_ACTION_ROLES, async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const [user, nin, bvn] = await Promise.all([
    prisma.user.findUnique({ where: { id }, select: { firstName: true, lastName: true, middleName: true, ninVerified: true, bvnVerified: true } }),
    prisma.smileIdJob.findFirst({ where: { userId: id, nimcFullName: { not: null } }, orderBy: { createdAt: 'desc' }, select: { nimcFullName: true } }),
    prisma.bvnVerification.findFirst({ where: { userId: id, bvnFullName: { not: null } }, orderBy: { createdAt: 'desc' }, select: { bvnFullName: true } }),
  ]);
  if (!user) return NextResponse.json({ error: 'Customer not found' }, { status: 404 });
  return NextResponse.json({ success: true, data: { ...user, ninName: nin?.nimcFullName ?? null, bvnName: bvn?.bvnFullName ?? null } });
});

const bodySchema = nameSchema.extend({
  reason: z.string().trim().min(5, 'Give a short reason (it goes in the audit log).').max(300),
});

/** PATCH /api/admin/users/:id/name { firstName, lastName, middleName?, reason } — correct a customer's name. */
export const PATCH = withRoles(ACCOUNT_ACTION_ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the request.' }, { status: 400 });
  const { firstName, lastName, middleName, reason } = parsed.data;
  try {
    const data = await changeName({
      userId: id, firstName, lastName, middleName, staffReason: reason,
      actor: { id: ctx.user.sub, ip: getClientIp(req), ua: req.headers.get('user-agent') },
    });
    return NextResponse.json({ success: true, data });
  } catch (error) {
    if (error instanceof NameChangeError) return NextResponse.json({ error: error.message }, { status: error.status });
    throw error;
  }
});
