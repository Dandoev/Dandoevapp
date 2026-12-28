// ============================================================
// Staff actions on a customer's account (super admin and logistics admin):
//   Reset KYC        clear all six KYC steps so the customer does them again;
//                    the account, wallet, orders and history stay.
//   Delete account   erase the customer's personal data and login (as on a
//                    customer's own request), so they can register afresh.
// Applications still being decided are cancelled first (the bike goes back on sale).
// Plans that are running, money owed, recovery cases and (for deletion) wallet
// money block the action. The customer is told by SMS if they registered with a
// phone number, or by email if they registered with an email address.
// ============================================================
import prisma from './prisma';
import logger from './logger';
import { sendSms } from './termii';
import { sendEmail } from './resend';
import { deletePrivateFiles, deleteStoredFiles } from './storage';
import { performAccountDeletion } from './account-deletion';
import { broadcastStockUpdates, releaseBikeStock, type StockUpdateEvent } from './inventory';
import { forgetUserProfile } from './user-profile';
import { payDebtFromWallet, refundBank, refundWallet } from './account-closure-money';
import { PayoutError } from './payouts';
import { consumeForceDeleteCode } from './force-delete';

export type AccountAction = 'reset_kyc' | 'delete';

const CANCELLABLE = ['pending', 'under_review'] as const;
const RUNNING = ['approved', 'active', 'defaulted'] as const;
const UNPAID = ['upcoming', 'overdue', 'failed', 'partial'] as const;

const isPlaceholderEmail = (e: string | null | undefined) => !e || /@phone\.dandoev\.|@deleted\.invalid$/.test(e);
const mask = (s: string) => (s.includes('@') ? s.replace(/^(.{2}).*(@.*)$/, '$1•••$2') : `•••${s.slice(-4)}`);

export interface AccountActionPreview {
  user: { id: string; name: string; registeredWith: 'phone' | 'email'; notifyVia: 'sms' | 'email' | null; contact: string | null };
  cancelApplications: { id: string; status: string; bike: string | null }[];
  blockers: string[];
  /**
   * Super admin only: blockers a force delete may override (money owed, plans, recovery).
   * forceAllowed is false when something can't be overridden (staff account, wallet refund).
   */
  force: { allowed: boolean; overrides: string[]; effects: string[] };
  kyc: { riderChecks: number; documents: number; faceChecks: number; bvnChecks: number; addressChecks: number; guarantors: number };
  wallet: number;
  /** Delete only: the wallet pays what they owe, the rest is refunded to their bank (super admin). */
  money: { owed: number; walletPays: number; refund: number; refundTo: string | null } | null;
}

const ngn = (n: number) => `₦${Math.round(n).toLocaleString('en-NG')}`;

/** What the action would do to this customer, and what stands in the way. */
export async function previewAccountAction(userId: string, action: AccountAction, actorRole?: string): Promise<AccountActionPreview | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true, firstName: true, lastName: true, email: true, phone: true, role: true, customerStatus: true,
      wallet: { select: { mainBalance: true, lockedSaving: true } },
    },
  });
  if (!user) return null;

  const [loans, unpaid, recovery, riderChecks, documents, faceChecks, bvnChecks, addressChecks, guarantors] = await Promise.all([
    prisma.loan.findMany({ where: { userId }, select: { id: true, status: true, disbursedAt: true, bike: { select: { name: true } } } }),
    // Owed = payments on plans that have started (bike received). An approved plan's schedule
    // before handover is provisional and nothing on it is due.
    prisma.repayment.aggregate({ where: { loanRelation: { userId, disbursedAt: { not: null } }, status: { in: [...UNPAID] } }, _sum: { amount: true, amountPaid: true, lateFee: true } }),
    prisma.recoveryCase.count({ where: { loan: { userId }, status: { in: ['active', 'on_hold'] } } }).catch(() => 0),
    prisma.riderVerification.count({ where: { userId } }),
    prisma.kycDocument.count({ where: { userId, loanId: null } }),
    prisma.smileIdJob.count({ where: { userId } }),
    prisma.bvnVerification.count({ where: { userId } }),
    prisma.addressVerification.count({ where: { userId } }),
    prisma.guarantor.count({ where: { applicantUserId: userId, loanId: null } }),
  ]);

  // hard: never overridden. soft: a super admin may override with a force delete.
  const hard: string[] = [];
  const blockers: string[] = [];
  if (user.role !== 'customer') hard.push('This is a staff account. Staff accounts are managed in Users, not deleted here.');
  const running = loans.filter((l) => (RUNNING as readonly string[]).includes(l.status));
  const owed = Math.max(0, Number(unpaid._sum.amount ?? 0) + Number(unpaid._sum.lateFee ?? 0) - Number(unpaid._sum.amountPaid ?? 0));
  const wallet = Number(user.wallet?.mainBalance ?? 0) + Number(user.wallet?.lockedSaving ?? 0);
  if (recovery > 0) blockers.push('They have an open debt-recovery case.');

  let money: AccountActionPreview['money'] = null;
  if (action === 'delete') {
    // The wallet pays the debt first; a plan is only closed this way if it has started and the wallet covers all of it.
    const notStarted = running.filter((l) => !l.disbursedAt);
    if (notStarted.length) blockers.push(`They have ${notStarted.length} approved plan(s) waiting for the bike to be handed over (${notStarted.map((l) => l.bike?.name ?? 'bike').join(', ')}). Close the plan first.`);
    if (owed > 0.5 && wallet + 0.5 < owed) blockers.push(`They owe ${ngn(owed)} and their wallet holds only ${ngn(wallet)}: ${ngn(owed - wallet)} is still to be paid.`);
    const walletPays = Math.min(wallet, owed);
    const refund = Math.max(0, Math.round((wallet - walletPays) * 100) / 100);
    let refundTo: string | null = null;
    if (refund > 0) {
      const bank = await refundBank(userId);
      refundTo = bank ? `${bank.bankName} ••${bank.accountNumber.slice(-4)}${bank.accountName ? ` (${bank.accountName})` : ''}` : null;
      if (!bank) hard.push(`Their wallet holds ${ngn(refund)} to refund, but no bank account is saved. Ask them to add one, or to withdraw it in the app.`);
    }
    if ((walletPays > 0 || refund > 0) && actorRole && actorRole !== 'super_admin') hard.push('Their wallet has money in it: only a super admin can pay their debt from it and refund the rest.');
    money = walletPays > 0 || refund > 0 || owed > 0 ? { owed, walletPays, refund, refundTo } : null;
  } else {
    if (running.length) blockers.push(`They have ${running.length} plan(s) that are ${running.map((l) => l.status).join(', ')}. Finish or close the plan first.`);
    if (owed > 0.5) blockers.push(`They still owe ${ngn(owed)}.`);
  }

  const started = running.filter((l) => l.disbursedAt);
  const waiting = running.filter((l) => !l.disbursedAt);
  const effects = [
    waiting.length ? `${waiting.length} approved plan(s) not yet handed over are closed and the bikes go back in stock.` : '',
    started.length && owed > 0.5 ? `${ngn(Math.max(0, owed - wallet))} still owed on ${started.length} running plan(s) is written off (the plan is marked defaulted; its records are kept).` : '',
    recovery > 0 ? 'Open debt-recovery cases are closed.' : '',
  ].filter(Boolean);
  const force = {
    allowed: action === 'delete' && actorRole === 'super_admin' && hard.length === 0 && blockers.length > 0,
    overrides: action === 'delete' ? [...blockers] : [],
    effects,
  };
  blockers.unshift(...hard);

  const registeredWith: 'phone' | 'email' = isPlaceholderEmail(user.email) ? 'phone' : 'email';
  const notifyVia = registeredWith === 'email' ? 'email' : user.phone ? 'sms' : null;
  const contact = notifyVia === 'email' ? user.email : user.phone;

  return {
    user: { id: user.id, name: `${user.firstName} ${user.lastName}`.trim(), registeredWith, notifyVia, contact: contact ? mask(contact) : null },
    cancelApplications: loans.filter((l) => (CANCELLABLE as readonly string[]).includes(l.status)).map((l) => ({ id: l.id, status: l.status, bike: l.bike?.name ?? null })),
    blockers,
    force,
    kyc: { riderChecks, documents, faceChecks, bvnChecks, addressChecks, guarantors },
    wallet,
    money,
  };
}

/** Tell the customer, the way they registered (SMS for phone, email for email). Never blocks the action. */
async function notifyCustomer(userId: string, action: AccountAction, extra = ''): Promise<'sms' | 'email' | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, email: true, phone: true } });
  if (!user) return null;
  const first = user.firstName || 'there';
  const text = action === 'delete'
    ? `DandoEv: Hello ${first}, your DandoEv account has been closed by our team.${extra} You can register again any time in the DandoEv app. Questions? Contact DandoEv support.`
    : `DandoEv: Hello ${first}, your KYC has been reset by our team. Please open the DandoEv app and complete your KYC again to apply for Buy Now, Pay Later.`;
  try {
    if (!isPlaceholderEmail(user.email)) {
      await sendEmail(user.email, action === 'delete' ? 'Your DandoEv account has been closed' : 'Please complete your KYC again', `<p>${text.replace(/^DandoEv: /i, '')}</p>`);
      return 'email';
    }
    if (user.phone) {
      await sendSms(user.phone, text, 'sms');
      return 'sms';
    }
  } catch (error) {
    logger.warn({ userId, action, error: (error as Error).message }, 'Account action notice failed');
  }
  return null;
}

/** Cancel applications still being decided; their bikes go back on sale. */
export async function cancelOpenApplications(userId: string, reason: string): Promise<number> {
  const open = await prisma.loan.findMany({ where: { userId, status: { in: [...CANCELLABLE] } }, select: { id: true, bikeId: true } });
  const updates: (StockUpdateEvent | null)[] = [];
  for (const l of open) {
    const upd = await prisma.$transaction(async (tx) => {
      const done = await tx.loan.updateMany({ where: { id: l.id, status: { in: [...CANCELLABLE] } }, data: { status: 'rejected', rejectionReason: reason } });
      return done.count ? releaseBikeStock(tx, l.bikeId, 1) : null;
    });
    updates.push(upd);
  }
  await broadcastStockUpdates(updates);
  return open.length;
}

/** Remove the six KYC steps' records and files (the account itself stays). */
async function eraseKyc(userId: string, clearDetails: boolean) {
  const [docs, riders] = await Promise.all([
    prisma.kycDocument.findMany({ where: { userId, loanId: null }, select: { fileUrl: true } }),
    prisma.riderVerification.findMany({ where: { userId }, select: { profileScreenshotPath: true, activityScreenshotPath: true, recordingPath: true } }),
  ]);
  await prisma.$transaction(async (tx) => {
    await tx.riderVerification.deleteMany({ where: { userId } });
    await tx.kycDocument.deleteMany({ where: { userId, loanId: null } });
    await tx.smileIdJob.deleteMany({ where: { userId } });
    await tx.bvnVerification.deleteMany({ where: { userId } });
    await tx.addressVerification.deleteMany({ where: { userId } });
    // KYC guarantors (copies on past applications stay with those applications).
    await tx.guarantor.deleteMany({ where: { applicantUserId: userId, loanId: null } });
    await tx.user.update({
      where: { id: userId },
      data: {
        bvn: null, bvnHash: null, bvnVerified: false, bvnVerifiedAt: null, ninNumber: null, ninHash: null, ninVerified: false, ninVerifiedAt: null, kycStatus: 'pending',
        // Step 1 (details) is done again too: address and date of birth. Name and phone are the account itself.
        ...(clearDetails ? { dateOfBirth: null, address: null, city: null, state: null } : {}),
      },
    });
  });
  await deleteStoredFiles(docs.map((d) => d.fileUrl)).catch(() => 0);
  await deletePrivateFiles([...docs.map((d) => d.fileUrl), ...riders.flatMap((r) => [r.profileScreenshotPath, r.activityScreenshotPath, r.recordingPath])]).catch(() => null);
}

export class AccountActionError extends Error {
  constructor(message: string, public readonly status = 409) { super(message); }
}

/** Reset KYC: the customer does all six steps again. */
export async function resetCustomerKyc(userId: string, actor: { id: string; ip?: string | null; ua?: string | null }, reason: string) {
  const preview = await previewAccountAction(userId, 'reset_kyc');
  if (!preview) throw new AccountActionError('Customer not found', 404);
  if (preview.blockers.length) throw new AccountActionError(preview.blockers.join(' '));

  const cancelled = await cancelOpenApplications(userId, `Cancelled: KYC reset by DandoEv (${reason}).`);
  await eraseKyc(userId, true);
  forgetUserProfile(userId);
  const notified = await notifyCustomer(userId, 'reset_kyc');
  await prisma.auditLog.create({
    data: {
      userId: actor.id, action: 'kyc_reset_by_staff', resource: 'user', resourceId: userId, ipAddress: actor.ip ?? null, userAgent: actor.ua ?? null,
      details: `KYC reset. Reason: ${reason}. Applications cancelled: ${cancelled}. Customer told by ${notified ?? 'nothing (no contact)'}.`,
    },
  });
  logger.info({ userId, cancelled, notified }, 'KYC reset by staff');
  return { cancelled, notified };
}

/**
 * Force delete: close what stands in the way. Approved plans not yet handed over are closed
 * (bike back in stock); running plans are marked defaulted with the unpaid amount written off;
 * recovery cases are closed. Loan and payment records are kept (anonymised by the deletion).
 */
async function closeForForceDelete(userId: string, reason: string): Promise<string[]> {
  const notes: string[] = [];
  const loans = await prisma.loan.findMany({
    where: { userId, status: { in: [...RUNNING] } },
    select: { id: true, status: true, disbursedAt: true, bikeId: true, chassisNumber: true, adminNotes: true, bike: { select: { name: true } } },
  });
  const updates: (StockUpdateEvent | null)[] = [];
  for (const l of loans) {
    if (!l.disbursedAt) {
      const upd = await prisma.$transaction(async (tx) => {
        await tx.loan.update({ where: { id: l.id }, data: { status: 'rejected', rejectionReason: `Closed: account force-deleted (${reason}).` } });
        if (l.chassisNumber) await tx.bikeUnit.updateMany({ where: { chassisNumber: l.chassisNumber.toUpperCase(), status: 'allocated' }, data: { status: 'in_stock', notes: null } });
        await tx.systemConfig.deleteMany({ where: { key: `handover:${l.id}` } });
        return releaseBikeStock(tx, l.bikeId, 1);
      });
      updates.push(upd);
      notes.push(`approved ${l.bike?.name ?? 'plan'} ${l.id.slice(0, 8)} closed before handover`);
    } else {
      const unpaid = await prisma.repayment.aggregate({ where: { loanId: l.id, status: { in: [...UNPAID] } }, _sum: { amount: true, amountPaid: true, lateFee: true } });
      const left = Math.max(0, Number(unpaid._sum.amount ?? 0) + Number(unpaid._sum.lateFee ?? 0) - Number(unpaid._sum.amountPaid ?? 0));
      const note = `Account force-deleted by a super admin (${reason}); ${ngn(left)} unpaid written off.`;
      await prisma.loan.update({ where: { id: l.id }, data: { status: 'defaulted', adminNotes: [l.adminNotes, note].filter(Boolean).join(' · ') } });
      notes.push(`${l.bike?.name ?? 'plan'} ${l.id.slice(0, 8)}: ${ngn(left)} written off`);
    }
  }
  const closed = await prisma.recoveryCase.updateMany({ where: { loan: { userId }, status: { in: ['active', 'on_hold'] } }, data: { status: 'closed' } }).catch(() => ({ count: 0 }));
  if (closed.count) notes.push(`${closed.count} recovery case(s) closed`);
  await broadcastStockUpdates(updates);
  return notes;
}

/** Delete account: erase personal data and login; the customer can register again. */
export async function deleteCustomerAccount(
  userId: string,
  actor: { id: string; role: string; ip?: string | null; ua?: string | null },
  reason: string,
  /** The super admin confirms the customer agreed: debt paid from the wallet, the rest refunded. */
  confirmMoney = false,
  /**
   * Super admin only: delete despite money owed / plans. The emailed code is optional for now
   * (switched off at the owner's request); when one is given it must be right.
   */
  force?: { code?: string },
) {
  const preview = await previewAccountAction(userId, 'delete', actor.role);
  if (!preview) throw new AccountActionError('Customer not found', 404);
  let forced: string[] = [];
  if (force) {
    if (actor.role !== 'super_admin') throw new AccountActionError('Only a super admin can force delete an account.', 403);
    if (!preview.force.allowed) throw new AccountActionError(preview.blockers.length ? preview.blockers.join(' ') : 'Nothing to force: delete it normally.');
    if (force.code) await consumeForceDeleteCode(actor.id, userId, force.code);
  } else if (preview.blockers.length) {
    throw new AccountActionError(preview.blockers.join(' '));
  }

  // Money first: if the refund can't be sent, the account is not deleted.
  let debtPaid = 0;
  let refund: Awaited<ReturnType<typeof refundWallet>> = null;
  if (preview.money && (preview.money.walletPays > 0 || preview.money.refund > 0)) {
    if (!confirmMoney) throw new AccountActionError('Confirm that the customer agreed to how their wallet money is handled.', 400);
    if (preview.money.walletPays > 0) debtPaid = await payDebtFromWallet(userId);
    try {
      refund = await refundWallet(userId, actor.id);
    } catch (error) {
      const msg = error instanceof PayoutError ? error.message : (error as Error).message;
      await prisma.auditLog.create({
        data: { userId: actor.id, action: 'account_closure_refund_failed', resource: 'user', resourceId: userId, ipAddress: actor.ip ?? null, details: `Debt paid from wallet: ${ngn(debtPaid)}. Refund not sent: ${msg}` },
      }).catch(() => null);
      throw new AccountActionError(`${debtPaid > 0 ? `${ngn(debtPaid)} of debt was paid from the wallet, but the ` : 'The '}refund was not sent, so the account was not deleted: ${msg}`, 502);
    }
  }

  if (force) forced = await closeForForceDelete(userId, reason);
  const cancelled = await cancelOpenApplications(userId, `Cancelled: account closed by DandoEv (${reason}).`);
  // Tell them first: their phone and email are erased by the deletion.
  const moneyNote = [
    debtPaid > 0 ? ` ${ngn(debtPaid)} from your wallet paid what was left on your plan.` : '',
    refund ? ` ${ngn(refund.amount)} has been sent to your bank account ${refund.bank}.` : '',
  ].join('');
  const notified = await notifyCustomer(userId, 'delete', moneyNote);
  await eraseKyc(userId, false);
  const request = await prisma.accountDeletionRequest.create({
    data: { userId, status: 'completed', adminNotes: `Deleted by staff. Reason: ${reason}`, reviewedBy: actor.id, reviewedAt: new Date(), completedAt: new Date() },
  });
  await performAccountDeletion(userId, { actorId: actor.id, deletionRequestId: request.id, ipAddress: actor.ip, userAgent: actor.ua });
  await prisma.auditLog.create({
    data: {
      userId: actor.id, action: force ? 'account_force_deleted' : 'account_deleted_by_staff', resource: 'user', resourceId: userId, ipAddress: actor.ip ?? null, userAgent: actor.ua ?? null,
      details: `${force ? `FORCE DELETE by super admin${force.code ? ' (code confirmed)' : ''}, overriding: ${preview.force.overrides.join(' ')} Done: ${forced.join('; ') || 'nothing to close'}. ` : ''}Account deleted by staff (not requested by the customer). Reason: ${reason}. Applications cancelled: ${cancelled}. Customer told by ${notified ?? 'nothing (no contact)'}.${debtPaid > 0 ? ` Debt paid from wallet: ${ngn(debtPaid)}.` : ''}${refund ? ` Refunded ${ngn(refund.amount)} to ${refund.bank} (Paystack ${refund.status}, ref ${refund.reference}).` : ''}`,
    },
  });
  logger.info({ userId, cancelled, notified, debtPaid, refund: refund?.amount ?? 0 }, 'Account deleted by staff');
  return { cancelled, notified, debtPaid, refund };
}
