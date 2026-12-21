// ============================================================
// Correcting the name on an account, so it matches the NIN / BVN record.
//   - The rider can do it in the app until their identity is confirmed or a plan is approved.
//     After that the name is what we checked (and what the agreement says), so only staff
//     can correct it. Without the lock, someone could pass the check and then rename the account.
//   - Staff (super admin, operations admin) can do it at any time, with a reason.
// Every change is in the audit log with the old and new name.
// ============================================================
import { z } from 'zod';
import prisma from './prisma';
import logger from './logger';
import { pushNotices, saveNotice, type Notice } from './customer-notice';
import { firstName, lastName, middleName } from './person-name';
import { supabaseAdmin } from './supabase';

export const nameSchema = z.object({ firstName, lastName, middleName });

export class NameChangeError extends Error {
  constructor(message: string, public readonly status = 409) { super(message); }
}

const PLAN_APPROVED = ['approved', 'active', 'defaulted', 'completed'] as const;

export type NameLock = 'verified' | 'plan' | null;

/** Why the rider can't change their own name any more, or null when they still can. */
export async function nameLock(user: { id: string; ninVerified: boolean; bvnVerified: boolean }): Promise<NameLock> {
  if (user.ninVerified || user.bvnVerified) return 'verified';
  const [check, plan] = await Promise.all([
    prisma.smileIdJob.findFirst({ where: { userId: user.id, OR: [{ status: 'clear' }, { reviewOutcome: 'approved' }] }, select: { id: true } }),
    prisma.loan.findFirst({ where: { userId: user.id, status: { in: [...PLAN_APPROVED] } }, select: { id: true } }),
  ]);
  return check ? 'verified' : plan ? 'plan' : null;
}

export const LOCK_MESSAGE: Record<Exclude<NameLock, null>, string> = {
  verified: 'Your identity is already confirmed, so your name is locked. Contact us if it needs correcting.',
  plan: 'You already have a plan in this name, so it is locked. Contact us if it needs correcting.',
};

export async function changeName(input: {
  userId: string;
  firstName: string;
  lastName: string;
  /** Left out: unchanged. Empty: no middle name. */
  middleName?: string;
  actor: { id: string; ip?: string | null; ua?: string | null };
  /** Staff only: why. Left out when the rider changes their own name. */
  staffReason?: string;
}) {
  const { userId, firstName, lastName, actor, staffReason } = input;
  const byStaff = staffReason !== undefined;
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, firstName: true, lastName: true, middleName: true, role: true, email: true, ninVerified: true, bvnVerified: true },
  });
  if (!user || user.email.endsWith('@deleted.invalid')) throw new NameChangeError('Account not found', 404);
  if (byStaff && user.role !== 'customer') throw new NameChangeError('Only customer names are changed here.', 403);
  const middleName = input.middleName === undefined ? user.middleName : input.middleName || null;
  if (user.firstName === firstName && user.lastName === lastName && (user.middleName ?? null) === (middleName ?? null)) throw new NameChangeError('That is already the name on the account.', 400);
  if (!byStaff) {
    const lock = await nameLock(user);
    if (lock) throw new NameChangeError(LOCK_MESSAGE[lock]);
  }

  const full = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' ');
  const from = full(user.firstName, user.middleName, user.lastName);
  const to = full(firstName, middleName, lastName);
  const outbox: Notice[] = [];
  await prisma.$transaction(async (tx) => {
    // The conditions stop a rider's change landing just after their identity was confirmed.
    const done = await tx.user.updateMany({
      where: { id: userId, ...(byStaff ? {} : { ninVerified: false, bvnVerified: false }) },
      data: { firstName, lastName, middleName },
    });
    if (!done.count) throw new NameChangeError(LOCK_MESSAGE.verified);
    await tx.auditLog.create({
      data: {
        userId: actor.id, action: byStaff ? 'name_corrected_by_staff' : 'name_changed_by_customer', resource: 'user', resourceId: userId,
        ipAddress: actor.ip ?? null, userAgent: actor.ua ?? null,
        details: `Name changed from "${from}" to "${to}".${byStaff ? ` Reason: ${staffReason}.` : ''}`,
      },
    });
    await saveNotice(tx, {
      userId, type: 'name_changed', title: 'Your name was changed',
      message: `The name on your DandoEV account is now ${to}.${byStaff ? ' Our team corrected it.' : ''} If this is wrong, please contact us.`,
    }, outbox);
  });
  pushNotices(outbox);

  // The login keeps its own copy of the name (used right after signing in). Ours is the one that counts.
  try {
    const { error } = await supabaseAdmin.auth.admin.updateUserById(userId, { user_metadata: { firstName, lastName } });
    if (error) throw error;
  } catch (error) {
    logger.warn({ userId, error: (error as Error).message }, 'Name changed, but not on the login');
  }
  return { firstName, lastName, middleName };
}
