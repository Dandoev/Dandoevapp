import { NextRequest, NextResponse } from 'next/server';
import { withRoles, getClientIp, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { LIVE_USER, startOfLagosToday } from '@/lib/admin-figures';

const MAP_ROLES = ['super_admin', 'operations_admin', 'compliance_officer'];

/** none: no plan running (an applicant, an outright order or a home address), so nothing to be up to date with. */
type PaymentState = 'current' | 'overdue' | 'defaulted' | 'none';

/**
 * GET /api/admin/fleet-map
 * Latest known location for each financed bike / order, with payment status.
 * Sources today: one-time application and delivery locations. GPS tracker
 * positions (source = 'tracker') appear here automatically once Phase 2 is connected.
 * Every view is written to the audit log.
 */
export const GET = withRoles(MAP_ROLES, async (req: NextRequest, ctx: ApiContext) => {
  try {
    const checkpoints = await prisma.locationCheckpoint.findMany({
      where: { user: LIVE_USER },
      orderBy: { recordedAt: 'desc' },
      take: 2000,
      include: {
        user: { select: { id: true, firstName: true, lastName: true, phone: true } },
        loan: { select: { id: true, status: true, bike: { select: { name: true } } } },
        order: { select: { id: true, status: true, bike: { select: { name: true } } } },
      },
    });

    // Keep only the most recent checkpoint per loan (or per order when there is no loan).
    const latest = new Map<string, (typeof checkpoints)[number]>();
    for (const c of checkpoints) {
      const key = c.loanId ? `loan:${c.loanId}` : c.orderId ? `order:${c.orderId}` : `cp:${c.id}`;
      if (!latest.has(key)) latest.set(key, c);
    }

    const loanIds = [...latest.values()].map((c) => c.loanId).filter((id): id is string => !!id);
    const overdue = loanIds.length
      ? await prisma.repayment.groupBy({
          by: ['loanId'],
          where: { loanId: { in: loanIds }, status: { not: 'paid' }, dueDate: { lt: startOfLagosToday() }, loanRelation: { disbursedAt: { not: null } } },
          _count: { _all: true },
        })
      : [];
    const overdueByLoan = new Map(overdue.map((o) => [o.loanId, o._count._all]));

    const points = [...latest.values()].map((c) => {
      const overdueInstallments = c.loanId ? overdueByLoan.get(c.loanId) ?? 0 : 0;
      const paymentState: PaymentState =
        c.loan?.status === 'defaulted' ? 'defaulted' : c.loan?.status !== 'active' ? 'none' : overdueInstallments > 0 ? 'overdue' : 'current';
      return {
        id: c.id,
        latitude: c.latitude,
        longitude: c.longitude,
        accuracyMeters: c.accuracyMeters,
        source: c.source,
        recordedAt: c.recordedAt,
        paymentState,
        overdueInstallments,
        customer: { id: c.user.id, name: `${c.user.firstName} ${c.user.lastName}`.trim(), phone: c.user.phone },
        loan: c.loan ? { id: c.loan.id, status: c.loan.status } : null,
        order: c.order ? { id: c.order.id, status: c.order.status } : null,
        bikeName: c.loan?.bike.name || c.order?.bike.name || null,
      };
    });

    await prisma.auditLog.create({
      data: {
        userId: ctx.user.sub,
        action: 'viewed_fleet_map',
        resource: 'location_checkpoint',
        details: `Viewed fleet map (${points.length} locations).`,
        ipAddress: getClientIp(req),
      },
    });

    return NextResponse.json({ success: true, data: points });
  } catch (error: any) {
    logger.error({ error: error.message, requestId: ctx.requestId }, 'Failed to load fleet map');
    return NextResponse.json({ error: 'Failed to load fleet map' }, { status: 500 });
  }
});
