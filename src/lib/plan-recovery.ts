// ============================================================
// A plan in default goes back to active once every overdue payment on it is paid.
// Checked after each payment, and again at the end of the daily run in case one was missed.
// ============================================================
import prisma from './prisma';
import logger from './logger';
import { enqueueNotification } from './queue';

/** Overdue: past its grace. Part-paying one can turn it 'partial', but the late fee stays, so it still counts until paid in full. */
const OVERDUE = { status: { not: 'paid' as const }, OR: [{ status: 'overdue' as const }, { lateFee: { gt: 0 } }] };

/** Put caught-up plans back to active (one customer's, or everyone's). Never throws; returns how many. */
export async function restoreCaughtUpPlans(userId?: string): Promise<number> {
  const log = logger.child({ service: 'plan-recovery' });
  // Not deleted accounts: a force delete writes off what they owed and leaves the plan in default for good.
  const caughtUp = {
    status: 'defaulted' as const, disbursedAt: { not: null },
    user: { NOT: { email: { endsWith: '@deleted.invalid' } } },
    repayments: { none: OVERDUE },
    ...(userId ? { userId } : {}),
  };
  let restored = 0;
  try {
    const plans = await prisma.loan.findMany({ where: caughtUp, select: { id: true, userId: true, adminNotes: true } });
    for (const plan of plans) {
      const done = await prisma.$transaction(async (tx) => {
        // Checked again as it changes, so two payments at once restore it (and tell them) only once.
        const back = await tx.loan.updateMany({
          where: { ...caughtUp, id: plan.id },
          data: { status: 'active', adminNotes: `${plan.adminNotes || ''}\nSystem: Back to active, all overdue payments paid.`.trim() },
        });
        if (back.count === 0) return false;
        const open = await tx.recoveryCase.findFirst({ where: { loanId: plan.id, status: { in: ['active', 'on_hold'] } }, select: { id: true } });
        if (open) {
          await tx.recoveryCase.update({
            where: { id: open.id },
            data: {
              status: 'settled', resolution: 'settled', closedAt: new Date(),
              activities: { create: { action: 'case_settled', notes: 'System: All overdue payments paid, so the plan is active again.' } },
            },
          });
        }
        await tx.auditLog.create({
          data: { userId: plan.userId, action: 'loan_default_cleared', resource: 'loan', resourceId: plan.id, details: 'Plan automatically put back to active: all overdue payments are paid.' },
        });
        return true;
      }).catch((e) => { log.warn({ error: (e as Error).message, loanId: plan.id }, 'Could not take a plan out of default'); return false; });
      if (!done) continue;
      restored++;
      log.info({ loanId: plan.id }, 'Plan back to active');
      await enqueueNotification({
        userId: plan.userId,
        type: 'loan_default_cleared',
        title: 'Your plan is back on track',
        message: 'You have paid all your overdue payments, so your plan is no longer in default. Thank you. Keep your wallet topped up so your next payments go through on time.',
        channels: ['push', 'email'],
      }).catch(() => null);
    }
  } catch (error) {
    log.warn({ error: (error as Error).message }, 'Checking for caught-up plans failed');
  }
  return restored;
}
