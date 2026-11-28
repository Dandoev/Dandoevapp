import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const submissionSchema = z.object({
  fullName: z.string().min(2).max(200),
  phone: z.string().min(7).max(20), relationship: z.string().min(2).max(100),
  occupation: z.string().max(200).optional(), idDocumentUrl: z.string().url(), proofOfAddressUrl: z.string().url(), workIdUrl: z.string().url().optional(),
  agreementAccepted: z.literal(true),
});
const draftSchema = submissionSchema.partial().omit({ agreementAccepted: true }).extend({
  agreementAccepted: z.boolean().optional(),
});
const tokenHash = (token: string) => crypto.createHash('sha256').update(token).digest('hex');
const tokenFrom = (req: NextRequest) => req.nextUrl.pathname.split('/').pop()!;

export async function GET(req: NextRequest) {
  const token = tokenFrom(req);
  try {
    const guarantor = await prisma.guarantor.findUnique({
      where: { inviteTokenHash: tokenHash(token) },
      include: { loan: { include: { bike: true, user: { select: { firstName: true, lastName: true, phone: true } } } } },
    });
    if (!guarantor || !guarantor.inviteExpiresAt || guarantor.inviteExpiresAt < new Date()) {
      return NextResponse.json({ error: 'This invitation is invalid or expired' }, { status: 404 });
    }
    await prisma.guarantor.update({ where: { id: guarantor.id }, data: { inviteDeliveryStatus: guarantor.inviteDeliveryStatus === 'sent' ? 'opened' : guarantor.inviteDeliveryStatus, inviteOpenedAt: guarantor.inviteOpenedAt || new Date() } });
    return NextResponse.json({ success: true, data: {
      guarantor: { fullName: guarantor.fullName, phone: guarantor.phone, relationship: guarantor.relationship, occupation: guarantor.occupation, idDocumentUrl: guarantor.idDocumentUrl, proofOfAddressUrl: guarantor.proofOfAddressUrl, workIdUrl: guarantor.workIdUrl, status: guarantor.status },
      loan: { id: guarantor.loan.id, applicantName: `${guarantor.loan.user.firstName} ${guarantor.loan.user.lastName}`, bikeName: guarantor.loan.bike.name, loanAmount: Number(guarantor.loan.loanAmount), totalRepayable: Number(guarantor.loan.totalRepayable), tenure: guarantor.loan.tenure, deductionFrequency: guarantor.loan.deductionFrequency },
    }});
  } catch (error) {
    logger.error({ error }, 'Guarantor invitation lookup failed');
    return NextResponse.json({ error: 'Unable to load this invitation right now' }, { status: 503 });
  }
}

export async function PATCH(req: NextRequest) {
  const parsed = draftSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid draft details', details: parsed.error.flatten() }, { status: 400 });
  try {
    const guarantor = await prisma.guarantor.findUnique({ where: { inviteTokenHash: tokenHash(tokenFrom(req)) }, select: { id: true, status: true, inviteExpiresAt: true } });
    if (!guarantor || !guarantor.inviteExpiresAt || guarantor.inviteExpiresAt < new Date()) return NextResponse.json({ error: 'This invitation is invalid or expired' }, { status: 404 });
    if (guarantor.status === 'accepted') return NextResponse.json({ error: 'This application has already been submitted' }, { status: 409 });
    const { agreementAccepted, ...draft } = parsed.data;
    const updated = await prisma.guarantor.update({ where: { id: guarantor.id }, data: { ...draft, ...(agreementAccepted === true ? { agreementAcceptedAt: new Date() } : {}) } });
    return NextResponse.json({ success: true, savedAt: new Date().toISOString() });
  } catch (error) {
    logger.error({ error }, 'Guarantor draft save failed');
    return NextResponse.json({ error: 'Unable to save your progress right now' }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  const parsed = submissionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Invalid verification submission', details: parsed.error.flatten() }, { status: 400 });
  const hash = tokenHash(tokenFrom(req));
  try {
    const guarantor = await prisma.guarantor.findUnique({ where: { inviteTokenHash: hash } });
    if (!guarantor || !guarantor.inviteExpiresAt || guarantor.inviteExpiresAt < new Date()) return NextResponse.json({ error: 'This invitation is invalid or expired' }, { status: 404 });
    if (guarantor.status === 'accepted') return NextResponse.json({ error: 'This invitation has already been completed' }, { status: 409 });
    if (!guarantor.verifiedAt) return NextResponse.json({ error: 'Complete Mono Prove identity verification before submitting the guarantor form.' }, { status: 409 });

    const isFamily = /parent|sibling|spouse|family|relative|child/i.test(parsed.data.relationship);
    if (!parsed.data.idDocumentUrl || !parsed.data.proofOfAddressUrl || (!isFamily && !parsed.data.workIdUrl)) {
      return NextResponse.json({ error: isFamily ? 'Means of ID and proof of address are required' : 'Means of ID, proof of address and work ID are required' }, { status: 400 });
    }
    await prisma.$transaction(async (tx) => {
      await tx.guarantor.update({ where: { id: guarantor.id }, data: {
        phone: parsed.data.phone, relationship: parsed.data.relationship, occupation: parsed.data.occupation || null,
        idDocumentUrl: parsed.data.idDocumentUrl, proofOfAddressUrl: parsed.data.proofOfAddressUrl, workIdUrl: parsed.data.workIdUrl || null,
        agreementAcceptedAt: new Date(), acceptedAt: new Date(),
        // `accepted` is the completed co-signing state. `registered` is only
        // appropriate for an incomplete/draft guarantor profile, and caused
        // the admin queue to keep showing submitted forms as invited.
        status: 'accepted', inviteDeliveryStatus: 'submitted', signatureUrl: `agreement://guarantor/${guarantor.id}`,
      }});
      await tx.auditLog.create({
        data: {
          userId: guarantor.applicantUserId,
          action: 'GUARANTOR_FORM_SUBMITTED',
          resource: 'guarantor',
          resourceId: guarantor.id,
          details: JSON.stringify({ loanId: guarantor.loanId }),
        },
      });
      const accepted = await tx.guarantor.count({ where: { loanId: guarantor.loanId, status: 'accepted', agreementAcceptedAt: { not: null } } });
      await tx.loan.update({ where: { id: guarantor.loanId }, data: { guarantorsVerified: accepted >= 2 } });
    });
    return NextResponse.json({ success: true, message: 'Guarantor form submitted for DandoEv review' });
  } catch (error) {
    logger.error({ error }, 'Guarantor verification failed');
    return NextResponse.json({ error: 'Guarantor verification could not be completed' }, { status: 502 });
  }
}
