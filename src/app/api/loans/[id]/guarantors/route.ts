import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { guarantorKind, GUARANTOR_KIND_LABEL, inviteShareMessage, shareableInviteLink } from '@/lib/guarantor-invites';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/**
 * GET /api/loans/:id/guarantors
 * The customer's own guarantors on this application, each with a link the customer can
 * share (WhatsApp, SMS, copy). The guarantor opens it and fills in their own details,
 * photo, NIN and documents. An expired link is renewed here.
 */
export const GET = withAuth(async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const loan = await prisma.loan.findFirst({
    where: { id, userId: ctx.user.sub },
    select: {
      id: true,
      status: true,
      guarantorsVerified: true,
      user: { select: { firstName: true, lastName: true } },
      guarantors: {
        orderBy: { createdAt: 'asc' },
        select: { id: true, fullName: true, kind: true, relationship: true, jobType: true, status: true, inviteToken: true, inviteExpiresAt: true, respondedAt: true, sourceGuarantorId: true },
      },
    },
  });
  if (!loan) return NextResponse.json({ error: 'Application not found' }, { status: 404 });

  const closed = ['rejected', 'completed', 'defaulted'].includes(loan.status);
  const applicant = `${loan.user.firstName} ${loan.user.lastName}`.trim();
  try {
    const guarantors = await Promise.all(loan.guarantors.map(async (g) => {
      const link = closed ? null : await shareableInviteLink(g);
      const kind = guarantorKind(g);
      return {
        id: g.id,
        fullName: g.fullName,
        kind,
        kindLabel: GUARANTOR_KIND_LABEL[kind],
        relationship: g.relationship,
        status: g.status,
        respondedAt: g.respondedAt,
        inviteLink: link,
        shareMessage: link ? inviteShareMessage(g.fullName, applicant, link) : null,
      };
    }));
    return NextResponse.json({ success: true, data: { loanId: loan.id, guarantorsVerified: loan.guarantorsVerified, guarantors } });
  } catch (error) {
    logger.error({ error: (error as Error).message, loanId: id }, 'Guarantor links failed');
    return NextResponse.json({ error: 'Could not load your guarantor links. Please try again.' }, { status: 500 });
  }
});
