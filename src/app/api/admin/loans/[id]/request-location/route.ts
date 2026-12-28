import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { enqueueNotification } from '@/lib/queue';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/**
 * POST /api/admin/loans/[id]/request-location
 * Asks the customer to add the location they didn't share when they applied. They add it from
 * their application in the app (POST /api/loans/[id]/location). At most one request a day.
 */
export const POST = withRoles(['super_admin', 'finance_admin', 'compliance_officer', 'operations_admin'], async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  try {
    const [loan, recent] = await Promise.all([
      prisma.loan.findUnique({
        where: { id },
        select: { userId: true, status: true, bike: { select: { name: true } }, locationCheckpoints: { where: { source: 'loan_application' }, take: 1, select: { id: true } } },
      }),
      prisma.auditLog.findFirst({
        where: { resource: 'loan', resourceId: id, action: 'loan_location_requested', createdAt: { gte: new Date(Date.now() - 86_400_000) } },
        select: { id: true },
      }),
    ]);
    if (!loan) return NextResponse.json({ error: 'Application not found' }, { status: 404 });
    if (!['pending', 'under_review'].includes(loan.status)) return NextResponse.json({ error: 'This application has already been decided.' }, { status: 409 });
    if (loan.locationCheckpoints.length) return NextResponse.json({ error: 'The customer has already shared their location.' }, { status: 409 });
    if (recent) return NextResponse.json({ error: 'You already asked in the last 24 hours. Give them time to reply.' }, { status: 409 });

    await enqueueNotification({
      userId: loan.userId,
      type: 'application_location_requested',
      title: 'Add your location to your application',
      message: `To help us review your ${loan.bike?.name ?? 'bike'} application, open it in the DandoEv app and tap "Share my location". If you'd rather not, we can check your address with you another way.`,
      channels: ['push'],
      payload: { loanId: id },
    });
    await prisma.auditLog.create({
      data: { userId: ctx.user.sub, action: 'loan_location_requested', resource: 'loan', resourceId: id, details: 'Asked the customer to add their location.' },
    });
    return NextResponse.json({ success: true, message: 'The customer has been asked to add their location.' });
  } catch (error) {
    logger.error({ error: (error as Error).message, loanId: id }, 'Could not ask for the location');
    return NextResponse.json({ error: 'Could not send the request.' }, { status: 500 });
  }
});
