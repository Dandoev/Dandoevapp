import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import prisma from '@/lib/prisma';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { getSetting } from '@/lib/integration-settings';
import { getLastRun, getSchedule, lagosClock, saveSchedule, TIME_PATTERN } from '@/lib/daily-ops-schedule';

const bodySchema = z.object({
  enabled: z.boolean(),
  time: z.string().regex(TIME_PATTERN, 'Use a time like 09:00'),
});

/** GET /api/admin/system/schedule: when the daily collection runs, and how the last run went. */
export const GET = withRoles(['super_admin', 'finance_admin', 'operations_admin'], async () => {
  const [schedule, lastRun, secret] = await Promise.all([getSchedule(), getLastRun(), getSetting('CRON_SECRET')]);
  return NextResponse.json({
    schedule,
    lastRun,
    now: lagosClock(),
    schedulerReady: (secret?.length ?? 0) >= 16,
  });
});

/** PUT /api/admin/system/schedule: change the time (Lagos) or switch the automatic run off. */
export const PUT = withRoles(['super_admin', 'finance_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid schedule' }, { status: 400 });
  const before = await getSchedule();
  await saveSchedule(parsed.data);
  await prisma.auditLog.create({
    data: {
      userId: ctx.user.sub,
      action: 'collection_schedule_updated',
      resource: 'loan_settings',
      resourceId: 'daily_ops_schedule',
      details: parsed.data.enabled
        ? `Automatic daily collection set to ${parsed.data.time} (Lagos time)${before.enabled ? `, was ${before.time}` : ', switched on'}.`
        : 'Automatic daily collection switched off (staff run it by hand).',
    },
  });
  return NextResponse.json({ success: true, schedule: parsed.data });
});
