import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import { runDailyOpsNow } from '@/lib/daily-ops-schedule';
import logger from '@/lib/logger';

export const maxDuration = 300;

/**
 * POST /api/admin/system/sweep
 * "Run now": savings, repayment collection, overdue fees and reminders, straight away.
 * Counts as today's run (the scheduled time later today is skipped).
 * Restricted to super_admin or finance_admin.
 */
export const POST = withRoles(
  ['super_admin', 'finance_admin'],
  async (_req: NextRequest, ctx: ApiContext) => {
    const log = logger.child({ requestId: ctx.requestId, route: 'admin/system/sweep' });
    log.info({ initiatedBy: ctx.user.sub }, 'Manual system sweep triggered by admin');

    const run = await runDailyOpsNow(ctx.user.sub);
    await prisma.auditLog.create({
      data: {
        userId: ctx.user.sub,
        action: 'daily_collection_run',
        resource: 'loan_settings',
        resourceId: 'daily_ops_schedule',
        details: run.ok ? 'Daily collection run by hand.' : `Daily collection run by hand failed: ${run.error}`,
      },
    }).catch(() => {});

    if (!run.ok) return NextResponse.json({ error: 'The run stopped with an error. Check server logs.', run }, { status: 500 });
    return NextResponse.json({ success: true, run });
  }
);
