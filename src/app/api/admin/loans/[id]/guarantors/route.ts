import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { viewableUrl } from '@/lib/storage';
import { sendGuarantorInvites, shareableInviteLink, guarantorKind, repairLoanGuarantorCopies } from '@/lib/guarantor-invites';
import { mandateView } from '@/lib/mandate-service';
import { mainMandate } from '@/lib/direct-debit';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const loanIdOf = (req: NextRequest) => req.nextUrl.pathname.split('/').slice(-2)[0];

/** GET /api/admin/loans/:id/guarantors — guarantor answers (with short-lived ID links) and the direct-debit status. */
export const GET = withRoles(['super_admin', 'finance_admin', 'compliance_officer', 'operations_admin'], async (req: NextRequest) => {
  const loanId = loanIdOf(req);
  // A guarantor the customer changed in the app before copies were kept in step: update it first.
  await repairLoanGuarantorCopies(loanId).catch((e) => logger.warn({ loanId, error: (e as Error).message }, 'Guarantor copy repair failed'));
  const loan = await prisma.loan.findUnique({
    where: { id: loanId },
    select: { guarantorsVerified: true, userId: true, guarantors: { orderBy: { createdAt: 'asc' } } },
  });
  if (!loan) return NextResponse.json({ error: 'Loan not found' }, { status: 404 });
  const mandate = await mainMandate(loan.userId);
  // Opening the link and refused submissions are recorded on the row that holds the link (the KYC row for a copy).
  const sourceIds = loan.guarantors.map((g) => g.sourceGuarantorId).filter((x): x is string => !!x);
  const sources = new Map((sourceIds.length
    ? await prisma.guarantor.findMany({ where: { id: { in: sourceIds } }, select: { id: true, inviteOpenedAt: true, inviteFailedAt: true, inviteFailureReason: true } })
    : []).map((s) => [s.id, s]));
  const linkActivity = (g: (typeof loan.guarantors)[number]) => {
    const src = (g.sourceGuarantorId && sources.get(g.sourceGuarantorId)) || g;
    return { openedAt: src.inviteOpenedAt, failedAt: src.inviteFailedAt, failureReason: src.inviteFailureReason };
  };

  const guarantors = await Promise.all(loan.guarantors.map(async (g) => ({
    ...(g.status === 'invited' ? linkActivity(g) : { openedAt: null, failedAt: null, failureReason: null }),
    id: g.id,
    fullName: g.fullName,
    phone: g.phone,
    email: g.email,
    relationship: g.relationship,
    kind: guarantorKind(g),
    jobType: g.jobType,
    occupation: g.occupation,
    status: g.status,
    invitedAt: g.invitedAt,
    respondedAt: g.respondedAt,
    inviteExpired: g.status === 'invited' && !!g.inviteExpiresAt && g.inviteExpiresAt < new Date(),
    inviteLink: await shareableInviteLink(g).catch(() => null),
    address: g.address,
    ninLast4: g.ninLast4,
    ninVerified: g.ninVerified,
    ninNameOnRecord: g.ninNameOnRecord,
    addressProofStatus: g.addressProofStatus,
    photo: await viewableUrl(g.photoUrl).catch(() => null),
    idDocument: await viewableUrl(g.idDocumentUrl).catch(() => null),
    addressProof: await viewableUrl(g.addressProofUrl).catch(() => null),
    workplaceProof: await viewableUrl(g.workplaceProofUrl).catch(() => null),
  })));

  return NextResponse.json({ success: true, data: { guarantorsVerified: loan.guarantorsVerified, guarantors, mandate: mandateView(mandate) } });
});

const actionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('resend'), guarantorId: z.string().uuid() }),
  z.object({ action: z.literal('verify') }),
  z.object({ action: z.literal('unverify') }),
  z.object({ action: z.literal('address'), guarantorId: z.string().uuid(), status: z.enum(['approved', 'rejected']) }),
]);

/** POST /api/admin/loans/:id/guarantors — resend an invite, or mark the guarantors verified after checking their IDs. */
export const POST = withRoles(['super_admin', 'finance_admin', 'compliance_officer'], async (req: NextRequest, ctx: ApiContext) => {
  const loanId = loanIdOf(req);
  const parsed = actionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
  const body = parsed.data;
  const log = logger.child({ route: 'admin/loans/guarantors', loanId, adminId: ctx.user.sub });

  const loan = await prisma.loan.findUnique({ where: { id: loanId }, select: { id: true, guarantors: { select: { id: true, status: true } } } });
  if (!loan) return NextResponse.json({ error: 'Loan not found' }, { status: 404 });

  if (body.action === 'resend') {
    if (!loan.guarantors.some((g) => g.id === body.guarantorId)) return NextResponse.json({ error: 'Guarantor not found' }, { status: 404 });
    const sent = await sendGuarantorInvites(loanId, body.guarantorId);
    if (!sent) return NextResponse.json({ error: 'This guarantor has already answered, or has no phone or email.' }, { status: 409 });
    return NextResponse.json({ success: true });
  }

  if (body.action === 'address') {
    if (!loan.guarantors.some((g) => g.id === body.guarantorId)) return NextResponse.json({ error: 'Guarantor not found' }, { status: 404 });
    const g = await prisma.guarantor.findUniqueOrThrow({ where: { id: body.guarantorId }, select: { fullName: true, addressProofUrl: true } });
    // The same document is on every copy of this guarantor (one per application): decide them all.
    await prisma.guarantor.updateMany({
      where: g.addressProofUrl ? { OR: [{ id: body.guarantorId }, { addressProofUrl: g.addressProofUrl }] } : { id: body.guarantorId },
      data: { addressProofStatus: body.status },
    });
    await prisma.auditLog.create({
      data: { userId: ctx.user.sub, action: body.status === 'approved' ? 'guarantor_address_approved' : 'guarantor_address_rejected', resource: 'loan', resourceId: loanId, details: `${g.fullName}'s proof of address ${body.status === 'approved' ? 'checked and accepted' : 'not accepted'}.` },
    }).catch((error) => log.warn({ error }, 'Audit log failed'));
    return NextResponse.json({ success: true });
  }

  if (body.action === 'verify' && (!loan.guarantors.length || loan.guarantors.some((g) => g.status !== 'accepted'))) {
    return NextResponse.json({ error: 'Every guarantor must accept before you can mark them verified.' }, { status: 409 });
  }
  const verified = body.action === 'verify';
  await prisma.loan.update({ where: { id: loanId }, data: { guarantorsVerified: verified } });
  // Verifying covers the documents: a proof of address nobody checked separately counts as checked.
  if (verified) await prisma.guarantor.updateMany({ where: { loanId, addressProofStatus: 'pending' }, data: { addressProofStatus: 'approved' } });
  await prisma.auditLog.create({
    data: { userId: ctx.user.sub, action: verified ? 'guarantors_verified' : 'guarantors_unverified', resource: 'loan', resourceId: loanId, details: verified ? 'Guarantor IDs checked and marked verified.' : 'Guarantors marked not verified.' },
  }).catch((error) => log.warn({ error }, 'Audit log failed'));
  return NextResponse.json({ success: true, data: { guarantorsVerified: verified } });
});
