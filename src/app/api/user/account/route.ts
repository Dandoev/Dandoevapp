import { NextRequest, NextResponse } from 'next/server';
import { withAuth, getClientIp, type ApiContext } from '@/lib/api-handler';
import { supabaseAdmin } from '@/lib/supabase';
import { deleteStoredFiles } from '@/lib/storage';
import { forgetUserProfile } from '@/lib/user-profile';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

// Loan states that mean the user still has an open application or money owed.
const OPEN_LOAN_STATUSES = ['pending', 'under_review', 'approved', 'active', 'defaulted'] as const;

/**
 * DELETE /api/user/account
 * Permanently deletes the authenticated user's account (App Store Guideline 5.1.1(v)).
 *
 * - Blocked while a loan is open/outstanding or the wallet still holds money,
 *   so customers don't lose funds or escape an active credit agreement.
 * - Removes the login (Supabase Auth), notifications, sessions, push token and
 *   KYC documents not tied to a loan (including the stored files).
 * - Erases personal profile data. Loan, repayment and payment records — and the
 *   KYC documents attached to those loans — are kept in de-identified form, as
 *   required by financial record-keeping obligations.
 */
export const DELETE = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const userId = ctx.user.sub;
  const log = logger.child({ requestId: ctx.requestId, route: 'user/account', userId });

  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { wallet: true },
    });

    if (user) {
      // ---- 1. Block deletion while obligations remain ----
      const openLoan = await prisma.loan.findFirst({
        where: { userId, status: { in: [...OPEN_LOAN_STATUSES] } },
        select: { id: true, status: true },
      });

      if (openLoan) {
        return NextResponse.json(
          {
            error:
              'Your account cannot be deleted while you have an open loan application or an outstanding balance. Please complete your loan or contact support.',
            code: 'OUTSTANDING_LOAN',
          },
          { status: 409 }
        );
      }

      const mainBalance = Number(user.wallet?.mainBalance ?? 0);
      const lockedSaving = Number(user.wallet?.lockedSaving ?? 0);
      if (mainBalance > 0 || lockedSaving > 0) {
        return NextResponse.json(
          {
            error:
              'Your wallet still holds funds. Please withdraw your balance or contact support before deleting your account.',
            code: 'WALLET_BALANCE',
          },
          { status: 409 }
        );
      }

      // ---- 2. Remove personal data ----
      const removableDocs = await prisma.kycDocument.findMany({
        where: { userId, loanId: null },
        select: { fileUrl: true },
      });

      await prisma.$transaction(async (tx) => {
        await tx.notification.deleteMany({ where: { userId } });
        await tx.refreshToken.deleteMany({ where: { userId } });
        await tx.idempotencyKey.deleteMany({ where: { userId } });
        await tx.kycDocument.deleteMany({ where: { userId, loanId: null } });
        await tx.guarantor.updateMany({ where: { userId }, data: { userId: null } });

        await tx.user.update({
          where: { id: userId },
          data: {
            email: `deleted-${userId}@deleted.invalid`,
            phone: null,
            firstName: 'Deleted',
            lastName: 'User',
            passwordHash: 'DELETED',
            customerStatus: 'suspended',
            dateOfBirth: null,
            address: null,
            city: null,
            state: null,
            employmentStatus: null,
            monthlyIncome: null,
            employerName: null,
            employerAddress: null,
            bvn: null,
            ninNumber: null,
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

        await tx.auditLog.create({
          data: {
            userId,
            action: 'account_deleted',
            resource: 'user',
            resourceId: userId,
            details: 'User deleted their account. Personal data erased; financial records retained in de-identified form.',
            ipAddress: getClientIp(req),
            userAgent: req.headers.get('user-agent'),
          },
        });
      });

      const filesRemoved = await deleteStoredFiles(removableDocs.map((d) => d.fileUrl));
      log.info({ docsRemoved: removableDocs.length, filesRemoved }, 'User profile data erased');
    } else {
      // Login exists without a profile row (e.g. signed up directly via Supabase) — only the login remains.
      log.info('No profile record found; deleting login only');
    }

    // ---- 3. Delete the login itself ----
    const { error: authError } = await supabaseAdmin.auth.admin.deleteUser(userId);
    if (authError && authError.status !== 404) {
      // Profile data is already erased; the client can safely retry.
      log.error({ error: authError.message }, 'Failed to delete Supabase auth user');
      return NextResponse.json(
        { error: 'We could not finish deleting your account. Please try again.' },
        { status: 502 }
      );
    }

    forgetUserProfile(userId);
    log.info('Account deleted');
    return NextResponse.json({ success: true, message: 'Your account has been deleted.' });
  } catch (error: any) {
    log.error({ error: error.message }, 'Account deletion failed');
    return NextResponse.json({ error: 'Failed to delete account. Please try again.' }, { status: 500 });
  }
});
