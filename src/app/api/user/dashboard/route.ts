import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import { savingsInPayments } from '@/lib/loan-engine';
import logger from '@/lib/logger';
import { walletPosition } from '@/lib/wallet-owed';
import { viewableUrl } from '@/lib/storage';

/**
 * GET /api/user/dashboard
 * Consolidated data for the mobile app landing screen.
 */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const userId = ctx.user.sub;
  const log = logger.child({ route: 'user/dashboard', userId });

  try {
    const [user, activeLoan, notifications, unreadCount] = await Promise.all([
      // 1. User profile and wallet
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          kycStatus: true,
          customerStatus: true,
          profileImageUrl: true,
          workAreas: true,
          riderVerifications: { select: { id: true }, take: 1 },
          wallet: true,
        },
      }),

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

      // 3. Recent notifications
      prisma.notification.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: 5,
      }),

      // 4. Unread count, for the dot on the bell (not just the 5 shown)
      prisma.notification.count({ where: { userId, isRead: false } }),
    ]);

    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }

    // The balance shown is the wallet less what they owe now, so it can be a minus.
    const position = await walletPosition(prisma, userId);

    // Calculate loan progress or other stats
    let loanSummary = null;
    if (activeLoan) {
      // Savings included in each payment (newer plans) go to savings, not towards the bike.
      const savingsEach = (await savingsInPayments(prisma, [activeLoan.id])).get(activeLoan.id) ?? 0;
      const paidReps = activeLoan.repayments.filter(r => r.status === 'paid');
      const totalPaid = paidReps.reduce((sum, r) => sum + Number(r.amountPaid), 0) - savingsEach * paidReps.length;
      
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
        kycStatus: user.kycStatus,
        customerStatus: user.customerStatus,
        // Gave their work details before we asked where they ride.
        needsWorkAreas: user.riderVerifications.length > 0 && user.workAreas.length === 0,
        wallet: { ...user.wallet, mainBalance: position.balance, moneyInWallet: position.main, owed: position.owed },
        photoUrl: await viewableUrl(user.profileImageUrl, 3600).catch(() => null),
      },
      loan: loanSummary,
      notifications,
      unreadCount,
    });

  } catch (error: any) {
    log.error({ error: error.message }, 'Failed to fetch mobile dashboard data');
    return NextResponse.json({ error: 'Failed to load dashboard' }, { status: 500 });
  }
});
