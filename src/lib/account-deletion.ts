// ============================================================
// Account Deletion — admin-reviewed (App Store Guideline 5.1.1(v))
// 1. The user submits a deletion request from the app.
// 2. An admin reviews it; approval is only possible when the user
//    owes nothing and is not in default (checked again on approval).
// 3. On approval, personal data is erased and the login deleted.
// ============================================================
import prisma from './prisma';
import logger from './logger';
import { supabaseAdmin } from './supabase';
import { deleteStoredFiles, deletePrivateFiles } from './storage';
import { forgetUserProfile } from './user-profile';

/** Promised review time, shown to users in the app. */
export const DELETION_REVIEW_DAYS = 7;

const OPEN_LOAN_STATUSES = ['pending', 'under_review', 'approved', 'active', 'defaulted'] as const;
/** Applications still being decided: cancelled when the account is deleted, never a blocker. */
const UNDECIDED = ['pending', 'under_review'];
const UNPAID_REPAYMENT_STATUSES = ['upcoming', 'overdue', 'failed', 'partial'] as const;

export interface DeletionBlocker {
  code: 'OPEN_LOAN' | 'OUTSTANDING_BALANCE' | 'DEFAULTED' | 'RECOVERY_CASE' | 'WALLET_BALANCE';
  message: string;
}

export interface DeletionCheck {
  canDelete: boolean;
  blockers: DeletionBlocker[];
  summary: {
    openLoans: { id: string; status: string }[];
    cancelApplications: number;
    outstandingAmount: number;
    overdueInstallments: number;
    mainBalance: number;
    lockedSaving: number;
    customerStatus: string | null;
  };
}

/**
 * Check whether a user's account may be deleted: no open loans,
 * no unpaid installments, not in default, no recovery case and an empty wallet.
 */
export async function checkDeletionEligibility(userId: string): Promise<DeletionCheck> {
  const [user, openLoans, unpaidRepayments, openRecoveryCases] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { customerStatus: true, wallet: { select: { mainBalance: true, lockedSaving: true } } },
    }),
    prisma.loan.findMany({
      where: { userId, status: { in: [...OPEN_LOAN_STATUSES] } },
      select: { id: true, status: true, disbursedAt: true },
    }),
    // Owed = payments on plans whose bike was picked up. Before pickup the schedule is provisional.
    prisma.repayment.findMany({
      where: { userId, status: { in: [...UNPAID_REPAYMENT_STATUSES] }, loanRelation: { disbursedAt: { not: null } } },
      select: { amount: true, amountPaid: true, lateFee: true, status: true },
    }),
    prisma.recoveryCase.count({
      where: { loan: { userId }, status: { in: ['active', 'on_hold'] } },
    }),
  ]);

  const outstandingAmount = unpaidRepayments.reduce(
    (sum, r) => sum + Math.max(0, Number(r.amount) + Number(r.lateFee) - Number(r.amountPaid)),
    0
  );
  const overdueInstallments = unpaidRepayments.filter((r) => r.status !== 'upcoming').length;
  const mainBalance = Number(user?.wallet?.mainBalance ?? 0);
  const lockedSaving = Number(user?.wallet?.lockedSaving ?? 0);
  const defaulted = user?.customerStatus === 'defaulted' || openLoans.some((l) => l.status === 'defaulted');

  const blockers: DeletionBlocker[] = [];
  if (defaulted) {
    blockers.push({ code: 'DEFAULTED', message: 'Customer is in default on a loan.' });
  }
  const running = openLoans.filter((l) => !UNDECIDED.includes(l.status));
  const waitingPickup = running.filter((l) => l.status === 'approved' && !l.disbursedAt);
  const started = running.filter((l) => l.disbursedAt);
  if (waitingPickup.length > 0) {
    blockers.push({
      code: 'OPEN_LOAN',
      message: `Customer has ${waitingPickup.length} approved plan(s) waiting for bike pickup. A super admin can close it with Users → Delete account → Force delete.`,
    });
  }
  if (started.length > 0) {
    blockers.push({
      code: 'OPEN_LOAN',
      message: `Customer has ${started.length} running plan(s): ${started.map((l) => l.status).join(', ')}.`,
    });
  }
  if (outstandingAmount > 0) {
    blockers.push({
      code: 'OUTSTANDING_BALANCE',
      message: `Customer owes ₦${outstandingAmount.toLocaleString()} across ${unpaidRepayments.length} unpaid installment(s).`,
    });
  }
  if (openRecoveryCases > 0) {
    blockers.push({ code: 'RECOVERY_CASE', message: 'Customer has an open debt-recovery case.' });
  }
  if (mainBalance > 0 || lockedSaving > 0) {
    blockers.push({
      code: 'WALLET_BALANCE',
      message: `Wallet still holds ₦${(mainBalance + lockedSaving).toLocaleString()} that must be paid out first. Withdraw it to your bank in the app (Payments → Withdraw).`,
    });
  }

  return {
    canDelete: blockers.length === 0,
    blockers,
    summary: {
      openLoans: running.map(({ id, status }) => ({ id, status })),
      /** Applications still being decided: cancelled on deletion. */
      cancelApplications: openLoans.filter((l) => UNDECIDED.includes(l.status)).length,
      outstandingAmount,
      overdueInstallments,
      mainBalance,
      lockedSaving,
      customerStatus: user?.customerStatus ?? null,
    },
  };
}

/**
 * Erase the user's personal data and delete their login.
 * Loan, repayment, payment and audit records — and KYC documents attached
 * to loans — are kept in de-identified form for regulatory record-keeping.
 * Safe to retry: every step is idempotent.
 */
export async function performAccountDeletion(
  userId: string,
  audit: { actorId: string; deletionRequestId: string; ipAddress?: string | null; userAgent?: string | null }
): Promise<void> {
  const log = logger.child({ service: 'account-deletion', userId, deletionRequestId: audit.deletionRequestId });

  const removableDocs = await prisma.kycDocument.findMany({
    where: { userId, loanId: null },
    select: { fileUrl: true },
  });
  const photo = await prisma.user.findUnique({ where: { id: userId }, select: { profileImageUrl: true } });
  const riderEvidence = await prisma.riderVerification.findMany({
    where: { userId },
    select: { profileScreenshotPath: true, activityScreenshotPath: true, recordingPath: true },
  });

  const faults = await prisma.opsFault.findMany({ where: { userId }, select: { files: true } });

  // Keep a minimal label so staff can tell deleted accounts apart (Account Deletions → Deleted accounts):
  // first name, last initial and the last 4 digits of the phone. Nothing else is kept.
  const before = await prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true, phone: true, email: true, createdAt: true } });
  if (before && !before.email.endsWith('@deleted.invalid')) {
    const label = {
      name: [before.firstName, before.lastName ? `${before.lastName.trim().charAt(0)}.` : ''].filter(Boolean).join(' '),
      phoneLast4: before.phone ? before.phone.slice(-4) : null,
      customerSince: before.createdAt.toISOString(),
      deletedAt: new Date().toISOString(),
      deletionRequestId: audit.deletionRequestId,
    };
    const key = `deleted_account:${userId}`;
    await prisma.systemConfig.upsert({ where: { key }, create: { key, value: JSON.stringify(label) }, update: {} }).catch(() => null);
  }

  await prisma.$transaction(async (tx) => {
    await tx.riderVerification.deleteMany({ where: { userId } });
    await tx.notification.deleteMany({ where: { userId } });
    await tx.refreshToken.deleteMany({ where: { userId } });
    // DandoEv Riders app: sign the phone out, drop codes and alerts.
    await tx.opsRiderSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    await tx.opsRiderOtp.deleteMany({ where: { userId } });
    await tx.opsRiderAlert.deleteMany({ where: { userId } });
    await tx.opsRiderSafety.deleteMany({ where: { userId } }); // someone else's name and number
    await tx.opsEmergency.deleteMany({ where: { userId } });
    await tx.opsFault.deleteMany({ where: { userId } }); // their words, photos and videos
    await tx.idempotencyKey.deleteMany({ where: { userId } });
    await tx.kycDocument.deleteMany({ where: { userId, loanId: null } });
    await tx.guarantor.updateMany({ where: { userId }, data: { userId: null } });
    await tx.auditLog.updateMany({ where: { userId, action: 'loan_location_typed' }, data: { details: null } }); // an address they typed
    await tx.auditLog.updateMany({ where: { resourceId: userId, action: 'customer_details_edited' }, data: { details: null } }); // their old and new address and date of birth

    await tx.user.update({
      where: { id: userId },
      data: {
        email: `deleted-${userId}@deleted.invalid`,
        phone: null,
        firstName: 'Deleted',
        lastName: 'User',
        middleName: null,
        passwordHash: 'DELETED',
        customerStatus: 'suspended',
        dateOfBirth: null,
        address: null,
        city: null,
        state: null,
        employmentStatus: null,
        workAreas: [],
        monthlyIncome: null,
        employerName: null,
        employerAddress: null,
        bvn: null,
        bvnHash: null,
        ninNumber: null,
        ninHash: null,
        bankName: null,
        bankAccountNumber: null,
        bankAccountName: null,
        profileImageUrl: null,
        twoFactorEnabled: false,
        twoFactorSecret: null,
        monoAccountId: null,
        monoStatus: null,
        paystackCustomerCode: null,
        paystackAuthCode: null,
        pushToken: null,
        pushPlatform: null,
      },
    });

    await tx.accountDeletionRequest.updateMany({
      where: { userId },
      data: { reason: null }, // the user's free-text reason may contain personal data
    });

    await tx.auditLog.create({
      data: {
        userId: audit.actorId,
        action: 'account_deleted',
        resource: 'user',
        resourceId: userId,
        details: `Account deleted after admin approval of request ${audit.deletionRequestId}. Personal data erased; financial records retained in de-identified form.`,
        ipAddress: audit.ipAddress ?? null,
        userAgent: audit.userAgent ?? null,
      },
    });
  });

  const filesRemoved = await deleteStoredFiles(removableDocs.map((d) => d.fileUrl));
  await deletePrivateFiles([
    ...removableDocs.map((d) => d.fileUrl),
    ...riderEvidence.flatMap((r) => [r.profileScreenshotPath, r.activityScreenshotPath, r.recordingPath]),
    photo?.profileImageUrl,
    ...faults.flatMap((f) => f.files),
  ]);
  log.info({ docsRemoved: removableDocs.length, filesRemoved }, 'Personal data erased');

  const { error } = await supabaseAdmin.auth.admin.deleteUser(userId);
  if (error && error.status !== 404) {
    log.error({ error: error.message }, 'Failed to delete Supabase login');
    throw new Error(`Personal data was erased but the login could not be deleted: ${error.message}`);
  }

  forgetUserProfile(userId);
  log.info('Account deleted');
}
