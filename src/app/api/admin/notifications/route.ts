import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { enqueueNotification } from '@/lib/queue';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const ROLES = ['super_admin', 'operations_admin'];
const MAX_RECIPIENTS = 20_000;

const AUDIENCES = {
  all: 'All customers',
  active_loan: 'Customers repaying a plan',
  overdue: 'Customers with an overdue payment',
  applicants: 'Customers with an application in review',
  no_plan: 'Customers without a plan',
  users: 'Selected customers',
} as const;
type Audience = keyof typeof AUDIENCES;

const CHANNELS = ['in_app', 'push', 'email', 'sms'] as const;

const sendSchema = z.object({
  audience: z.enum(Object.keys(AUDIENCES) as [Audience, ...Audience[]]),
  userIds: z.array(z.string().uuid()).max(500).optional(),
  title: z.string().trim().min(1, 'Add a title').max(65, 'Keep the title under 65 characters'),
  message: z.string().trim().min(1, 'Add a message').max(500, 'Keep the message under 500 characters'),
  channels: z.array(z.enum(CHANNELS)).min(1, 'Choose at least one channel'),
  dryRun: z.boolean().optional(),
}).refine((d) => d.audience !== 'users' || (d.userIds?.length ?? 0) > 0, { message: 'Choose at least one customer', path: ['userIds'] });

/** Prisma filter for each audience. Only customer accounts are ever messaged. */
function audienceWhere(audience: Audience, userIds?: string[]) {
  const customer = { role: 'customer' as const };
  switch (audience) {
    case 'all': return customer;
    case 'active_loan': return { ...customer, loans: { some: { status: { in: ['active', 'defaulted'] as any } } } };
    case 'overdue': return { ...customer, OR: [{ repayments: { some: { status: 'overdue' as const } } }, { loans: { some: { status: 'defaulted' as const } } }] };
    case 'applicants': return { ...customer, loans: { some: { status: { in: ['pending', 'under_review'] as any } } } };
    case 'no_plan': return { ...customer, loans: { none: {} } };
    case 'users': return { ...customer, id: { in: userIds ?? [] } };
  }
}

/**
 * GET /api/admin/notifications            — recent broadcasts (from the audit log)
 * GET /api/admin/notifications?search=ada — find customers to message individually
 */
export const GET = withRoles(ROLES, async (req: NextRequest) => {
  const search = new URL(req.url).searchParams.get('search')?.trim();

  if (search !== undefined) {
    if (search.length < 2) return NextResponse.json({ success: true, data: [] });
    const users = await prisma.user.findMany({
      where: {
        role: 'customer',
        OR: [
          { firstName: { contains: search, mode: 'insensitive' } },
          { lastName: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
          { phone: { contains: search } },
        ],
      },
      take: 10,
      orderBy: { createdAt: 'desc' },
      select: { id: true, firstName: true, lastName: true, email: true, phone: true, pushToken: true },
    });
    return NextResponse.json({
      success: true,
      data: users.map(({ pushToken, ...u }) => ({ ...u, hasPush: !!pushToken })),
    });
  }

  const logs = await prisma.auditLog.findMany({
    where: { action: 'notification_broadcast' },
    orderBy: { createdAt: 'desc' },
    take: 25,
    include: { user: { select: { firstName: true, lastName: true } } },
  });

  return NextResponse.json({
    success: true,
    audiences: AUDIENCES,
    data: logs.map((l) => {
      let d: any = {};
      try { d = JSON.parse(l.details ?? '{}'); } catch { /* older entry */ }
      return { id: l.id, sentAt: l.createdAt.toISOString(), sentBy: `${l.user.firstName} ${l.user.lastName}`, ...d };
    }),
  });
});

/**
 * POST /api/admin/notifications
 * { audience, userIds?, title, message, channels: ['in_app' | 'push' | 'email' | 'sms'], dryRun? }
 *
 * dryRun returns how many customers would receive it (and how many can get a
 * push), without sending. In-app entries are written straight away; push,
 * email and SMS go through the notification queue.
 */
export const POST = withRoles(ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const log = logger.child({ requestId: ctx.requestId, route: 'admin/notifications', adminId: ctx.user.sub });

  let body: unknown;
  try { body = await req.json(); } catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }); }
  const parsed = sendSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid request' }, { status: 400 });
  const { audience, userIds, title, message, channels, dryRun } = parsed.data;

  const where = audienceWhere(audience, userIds);
  const [total, withPush, withPhone] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.count({ where: { ...where, pushToken: { not: null } } }),
    prisma.user.count({ where: { ...where, phone: { not: null } } }),
  ]);

  if (dryRun) {
    return NextResponse.json({ success: true, data: { recipients: total, withPush, withPhone } });
  }
  if (total === 0) return NextResponse.json({ error: 'No customers match this audience.' }, { status: 400 });
  if (total > MAX_RECIPIENTS) {
    return NextResponse.json({ error: `This would reach ${total.toLocaleString()} customers. The limit per send is ${MAX_RECIPIENTS.toLocaleString()}.` }, { status: 400 });
  }

  const rl = await checkRateLimit(`admin-broadcast:${ctx.user.sub}`, { maxRequests: 10, windowSeconds: 3600 });
  if (!rl.allowed) return rateLimitResponse(rl);

  const recipients = await prisma.user.findMany({ where, select: { id: true } });
  const ids = recipients.map((r) => r.id);

  try {
    if (channels.includes('in_app')) {
      for (let i = 0; i < ids.length; i += 1000) {
        await prisma.notification.createMany({
          data: ids.slice(i, i + 1000).map((userId) => ({ userId, type: 'announcement', title, message })),
        });
      }
    }

    const outbound = channels.filter((c): c is 'push' | 'email' | 'sms' => c !== 'in_app');
    let queued = 0;
    if (outbound.length) {
      for (let i = 0; i < ids.length; i += 200) {
        const batch = ids.slice(i, i + 200);
        const results = await Promise.allSettled(batch.map((userId) =>
          enqueueNotification({ userId, type: 'announcement', title, message, channels: outbound, inApp: false })
        ));
        queued += results.filter((r) => r.status === 'fulfilled').length;
      }
    }

    const summary = { audience, audienceLabel: AUDIENCES[audience], title, message, channels, recipients: ids.length, withPush, queued };
    await prisma.auditLog.create({
      data: {
        userId: ctx.user.sub,
        action: 'notification_broadcast',
        resource: 'notification',
        details: JSON.stringify(summary),
      },
    });

    log.info({ audience, recipients: ids.length, channels }, 'Admin notification sent');
    return NextResponse.json({ success: true, data: summary });
  } catch (error: any) {
    log.error({ error: error.message }, 'Admin notification failed');
    return NextResponse.json({ error: 'Sending failed part-way. Check the audit log before sending again.' }, { status: 500 });
  }
});
