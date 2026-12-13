import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import prisma from '@/lib/prisma';
import { withRoles, getClientIp, type ApiContext } from '@/lib/api-handler';
import { naira } from '@/lib/customer-notice';
import { CREDIT_GROUPS, CREDIT_KINDS, audience, createBatch, listBatches, todayLagos, type CreditGroup } from '@/lib/customer-credits';

const ROLES = ['super_admin', 'finance_admin'] as const;

/**
 * GET /api/admin/money/credits: payments DandoEV has made (or dated) to customers.
 * ?preview=<group>: how many customers a group covers now.
 */
export const GET = withRoles([...ROLES], async (req: NextRequest) => {
  const group = req.nextUrl.searchParams.get('preview');
  if (group) {
    if (!(group in CREDIT_GROUPS)) return NextResponse.json({ error: 'Unknown group' }, { status: 400 });
    return NextResponse.json({ success: true, data: { count: (await audience(group as CreditGroup)).length } });
  }
  return NextResponse.json({ success: true, data: { batches: await listBatches(), kinds: CREDIT_KINDS, groups: CREDIT_GROUPS, today: todayLagos() } });
});

const schema = z.object({
  kind: z.enum(Object.keys(CREDIT_KINDS) as [keyof typeof CREDIT_KINDS, ...(keyof typeof CREDIT_KINDS)[]]),
  amount: z.number().positive('Enter the amount').max(1_000_000, 'At most ₦1,000,000 per customer'),
  reason: z.string().trim().min(3, 'Say why (kept for staff)').max(200),
  message: z.string().trim().max(300).optional().nullable(),
  sendOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  userId: z.string().uuid().optional(),
  group: z.enum(Object.keys(CREDIT_GROUPS) as [CreditGroup, ...CreditGroup[]]).optional(),
}).refine((b) => !!b.userId !== !!b.group, { message: 'Choose one customer or a group.' });

/**
 * POST /api/admin/money/credits: give money from DandoEV to one customer or a group, now or on a date.
 * Groups are super admin only.
 */
export const POST = withRoles([...ROLES], async (req: NextRequest, ctx: ApiContext) => {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the payment.' }, { status: 400 });
  const b = parsed.data;
  if (b.group && ctx.user.role !== 'super_admin') return NextResponse.json({ error: 'Only a super admin can send money to a group.' }, { status: 403 });
  if (b.sendOn && b.sendOn < todayLagos()) return NextResponse.json({ error: 'Choose today or a later date.' }, { status: 400 });

  const me = await prisma.user.findUnique({ where: { id: ctx.user.sub }, select: { firstName: true, lastName: true, email: true } });
  const myName = `${me?.firstName ?? ''} ${me?.lastName ?? ''}`.trim() || me?.email || 'Staff';

  let target;
  if (b.userId) {
    const u = await prisma.user.findFirst({ where: { id: b.userId, NOT: { email: { endsWith: '@deleted.invalid' } } }, select: { firstName: true, lastName: true } });
    if (!u) return NextResponse.json({ error: 'Customer not found.' }, { status: 404 });
    target = { type: 'user' as const, userId: b.userId, name: `${u.firstName} ${u.lastName}`.trim() };
  } else {
    target = { type: 'group' as const, group: b.group! };
  }

  const batch = await createBatch({ kind: b.kind, amount: b.amount, reason: b.reason, message: b.message, target, sendOn: b.sendOn, createdBy: ctx.user.sub, createdByName: myName });
  const who = target.type === 'user' ? target.name : CREDIT_GROUPS[target.group];
  await prisma.auditLog.create({
    data: {
      userId: ctx.user.sub, action: 'customer_credit', resource: target.type === 'user' ? 'user' : 'customer_group', resourceId: target.type === 'user' ? target.userId : target.group,
      ipAddress: getClientIp(req),
      details: `${CREDIT_KINDS[b.kind]} of ${naira(b.amount)} ${target.type === 'group' ? 'each ' : ''}to ${who}${batch.sendOn ? ` on ${batch.sendOn}` : ''}. Reason: ${b.reason}. ${batch.status === 'sent' ? `Paid ${batch.paidCount} (${naira(batch.paidTotal)}).` : batch.status}`,
    },
  }).catch(() => null);

  return NextResponse.json({
    success: true,
    data: batch,
    message: batch.sendOn ? `Set for ${batch.sendOn}.` : batch.status === 'sent' ? `Paid ${batch.paidCount} customer${batch.paidCount === 1 ? '' : 's'}, ${naira(batch.paidTotal)} in all.` : 'Saved.',
  });
});
