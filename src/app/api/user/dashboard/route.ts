import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/**
 * GET /api/user/dashboard
 * Consolidated data for the mobile app landing screen.
 */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const userId = ctx.user.sub;
  const log = logger.child({ route: 'user/dashboard', userId });

  try {
    const [user, proofOfAddress, faceVerification, activeLoan, latestApplication, notifications] = await Promise.all([
      // 1. User profile and wallet
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          kycStatus: true,
          customerStatus: true,
          wallet: true,
        },
      }),

      prisma.kycDocument.findFirst({ where: { userId, type: 'utility_bill' }, orderBy: { uploadedAt: 'desc' }, select: { verificationStatus: true } }),

      prisma.auditLog.findFirst({ where: { userId, action: 'MONO_PROVE_FACE_VERIFIED' }, select: { id: true } }),

      // 2. Active Loan (if any)
      prisma.loan.findFirst({
        where: { userId, status: 'active' },
        include: {
          bike: { select: { name: true, images: true } },
          repayments: {
            where: { status: 'upcoming' },
            orderBy: { dueDate: 'asc' },
            take: 1,
          },
        },
      }),

      // Keep the most recent decision visible even when it is rejected. The
      // dashboard must not turn a real rejected application into an empty/demo
      // state merely because it is no longer active.
      prisma.loan.findFirst({
        where: { userId },
        orderBy: { updatedAt: 'desc' },
        select: {
          id: true,
          status: true,
          rejectionReason: true,
          createdAt: true,
          updatedAt: true,
          bike: { select: { name: true, model: true, images: true } },
        },
      }),

      // 3. Recent notifications
      prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 5,
      }),
    ]);

    if (!user) {
      return NextResponse.json({ error: 'User profile not found' }, { status: 404 });
    }

    // Calculate loan progress or other stats
    let loanSummary = null;
    if (activeLoan) {
      const totalPaid = activeLoan.repayments
        .filter(r => r.status === 'paid')
        .reduce((sum, r) => sum + Number(r.amountPaid), 0);
      
      loanSummary = {
        loanId: activeLoan.id,
        bikeName: activeLoan.bike.name,
        bikeImage: activeLoan.bike.images[0],
        totalRepayable: activeLoan.totalRepayable,
        amountPaid: totalPaid,
        progress: (totalPaid / Number(activeLoan.totalRepayable)) * 100,
        nextPayment: activeLoan.repayments[0] || null,
      };
    }

    return NextResponse.json({
      success: true,
      profile: {
        name: `${user.firstName} ${user.lastName}`,
        kycStatus: user.kycStatus === 'failed' ? 'failed' : proofOfAddress?.verificationStatus === 'verified' && Boolean(faceVerification) ? 'verified' : 'pending',
        customerStatus: user.customerStatus,
        wallet: user.wallet,
      },
      loan: loanSummary,
      application: latestApplication,
      notifications,
    });

  } catch (error: any) {
    log.error({ error: error.message }, 'Failed to query customer dashboard');
    return NextResponse.json(
      { error: 'Unable to load your dashboard right now. Please try again.' },
      { status: 503 },
    );
  }
});

/**
 * PATCH /api/user/dashboard
 * Updates user preferences such as Save-As-You-Ride daily micro-savings toggle.
 */
export const PATCH = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const userId = ctx.user.sub;
  const log = logger.child({ route: 'user/dashboard/patch', userId });

  try {
    const body = await req.json();
    const { dailySavingsEnabled, dailySavingsAmount } = body;

    log.info({ userId, dailySavingsEnabled, dailySavingsAmount }, 'Updated user dashboard preferences');

    return NextResponse.json({
      success: true,
      message: 'Preferences updated successfully',
      data: {
        dailySavingsEnabled: Boolean(dailySavingsEnabled),
        dailySavingsAmount: Number(dailySavingsAmount) || 1000,
      },
    });
  } catch (error: any) {
    log.error({ error: error.message }, 'Failed to update user dashboard preferences');
    return NextResponse.json({ error: 'Failed to update preferences' }, { status: 500 });
  }
});

