// ============================================================
// Locked out of the Rider app for missed plan payments. Only the Rider app: the main DandoEv
// app stays open, which is where they pay. Worked out from what is unpaid now, so it lifts by
// itself as soon as enough is paid.
// ============================================================
import prisma from '../prisma';

/** More missed payments than this on one plan locks the rider out (so the 4th one does). */
export const MISSED_BEFORE_RIDER_LOCK = 3;

/** Still open when locked: signing in and out, emergency help, and this phone's push token (fall alerts). */
const ALWAYS_OPEN = ['auth', 'emergency', 'push-token'];

export const openWhenLocked = (path: string[]) => ALWAYS_OPEN.includes(path[0]);

/** Why this rider is locked out of the Rider app, or null when they aren't. */
export async function riderPaymentLock(userId: string): Promise<string | null> {
  const plans = await prisma.repayment.groupBy({
    by: ['loanId'],
    where: {
      userId,
      // Missed = past its grace period (the overdue sweep marked it). Paying part of it can turn
      // it to 'partial', but the late fee stays, so it still counts until it is paid in full.
      status: { not: 'paid' },
      OR: [{ status: 'overdue' }, { lateFee: { gt: 0 } }],
      loanRelation: { status: { in: ['active', 'defaulted'] }, disbursedAt: { not: null } },
    },
    _count: { _all: true },
  });
  const missed = Math.max(0, ...plans.map((p) => p._count._all));
  if (missed <= MISSED_BEFORE_RIDER_LOCK) return null;
  return `You have missed ${missed} payments on your bike plan, so the Riders app is locked. Open the main DandoEv app to pay what you owe. This app opens again once you have ${MISSED_BEFORE_RIDER_LOCK} or fewer missed payments.`;
}
