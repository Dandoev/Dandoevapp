// Guarantor invites: each guarantor gets a private link (/guarantor-invite/<token>) by
// text message (and email if they gave one), where they fill in their details, photo,
// NIN and documents, and accept.
//
// Guarantors are added once, as the last KYC step: those rows have no loan. When the
// customer applies, each is copied onto the loan (sourceGuarantorId points back), and
// the guarantor's answer on their link is copied to every such loan.
import crypto from 'crypto';
import type { Guarantor, Prisma } from '@prisma/client';
import prisma from './prisma';
import logger from './logger';
import { sendSms } from './termii';
import { sendEmail } from './resend';

export const INVITE_DAYS = 14;

export const newInviteToken = () => crypto.randomBytes(24).toString('base64url');

/** Every customer has two guarantors: one family member or friend, and one working person. */
export type GuarantorKind = 'family_friend' | 'professional';
export const GUARANTOR_KIND_LABEL: Record<GuarantorKind, string> = { family_friend: 'Family member or friend', professional: 'Working person' };

/** The guarantor's type: saved on the guarantor, or (older applications) a "Civil Servant" relationship. */
export const guarantorKind = (g: { kind?: string | null; relationship?: string | null }): GuarantorKind =>
  g.kind === 'professional' || g.kind === 'family_friend'
    ? g.kind
    : /civil\s*servant/i.test(g.relationship ?? '') ? 'professional' : 'family_friend';

export function inviteUrl(token: string) {
  return `${(process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '')}/guarantor-invite/${token}`;
}

/** The row that holds the guarantor's link: a loan's copy points to the KYC guarantor. */
export const inviteRowId = (g: { id: string; sourceGuarantorId?: string | null }) => g.sourceGuarantorId ?? g.id;

/** A valid token for this guarantor row, replacing a missing or expired one. */
async function freshToken(g: Pick<Guarantor, 'id' | 'inviteToken' | 'inviteExpiresAt'>) {
  if (g.inviteToken && g.inviteExpiresAt && g.inviteExpiresAt > new Date()) return g.inviteToken;
  const token = newInviteToken();
  await prisma.guarantor.update({ where: { id: g.id }, data: { inviteToken: token, inviteExpiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000) } });
  return token;
}

/**
 * The link the customer can share with a guarantor themselves (WhatsApp, SMS, copy).
 * For a loan's copy, the KYC guarantor's link. Null once the guarantor has answered.
 */
export async function shareableInviteLink(g: { id: string; status: string; inviteToken: string | null; inviteExpiresAt: Date | null; sourceGuarantorId?: string | null }) {
  if (g.status !== 'invited') return null;
  const row = g.sourceGuarantorId
    ? await prisma.guarantor.findUnique({ where: { id: g.sourceGuarantorId }, select: { id: true, status: true, inviteToken: true, inviteExpiresAt: true } })
    : g;
  if (!row || row.status !== 'invited') return null;
  return inviteUrl(await freshToken(row));
}

/** The message that goes with a shared link. */
export const inviteShareMessage = (guarantorName: string, applicant: string, link: string) =>
  `Hello ${guarantorName.split(' ')[0]}, I named you as my guarantor for a DandoEV bike payment plan. Please open this link to fill in your details (name, photo, NIN and documents) and submit: ${link}\n— ${applicant}`;

/**
 * Text (and email) one guarantor their link. Sent directly, not through the background
 * queue, so it goes out even when the worker is down; each channel is tried on its own.
 * Returns true when at least one message went out.
 */
async function deliverInvite(g: Guarantor, applicant: string, bikeName: string | null) {
  const token = await freshToken(g);
  const link = inviteUrl(token);
  const first = g.fullName.split(' ')[0];
  const sms = `DandoEV: Hello ${first}, ${applicant} named you as their guarantor for a ${bikeName ?? 'bike'} payment plan. Fill in your details and documents here: ${link}`;
  const log = logger.child({ service: 'guarantor-invites', guarantorId: g.id });
  let delivered = false;
  if (g.phone) {
    try {
      await sendSms(g.phone, sms, 'sms');
      delivered = true;
    } catch (error) {
      log.error({ error: (error as Error).message }, 'Guarantor invite SMS failed');
    }
  }
  if (g.email) {
    try {
      await sendEmail(g.email, `${applicant} asked you to be their guarantor`,
        `<p>Hello ${first},</p><p>${applicant} named you as their guarantor for a ${bikeName ?? 'DandoEV bike'} payment plan.</p><p><a href="${link}">Open your guarantor form</a> to add your photo, NIN and documents. The link is valid for ${INVITE_DAYS} days.</p>`);
      delivered = true;
    } catch (error) {
      log.error({ error: (error as Error).message }, 'Guarantor invite email failed');
    }
  }
  if (delivered) await prisma.guarantor.update({ where: { id: g.id }, data: { invitedAt: new Date() } });
  return delivered;
}

/** Text the customer's KYC guarantors who haven't answered yet (or just one of them). */
export async function sendKycGuarantorInvites(userId: string, onlyGuarantorId?: string, bikeName: string | null = null) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true } });
  if (!user) return 0;
  const rows = await prisma.guarantor.findMany({ where: { applicantUserId: userId, loanId: null, status: 'invited', ...(onlyGuarantorId ? { id: onlyGuarantorId } : {}) } });
  let sent = 0;
  for (const g of rows) if (await deliverInvite(g, `${user.firstName} ${user.lastName}`.trim(), bikeName)) sent++;
  logger.info({ userId, sent }, 'KYC guarantor invites sent');
  return sent;
}

/** Send (or re-send) invites to every guarantor on a loan who hasn't answered yet. */
export async function sendGuarantorInvites(loanId: string, onlyGuarantorId?: string) {
  const loan = await prisma.loan.findUnique({
    where: { id: loanId },
    select: { userId: true, user: { select: { firstName: true, lastName: true } }, bike: { select: { name: true } }, guarantors: true },
  });
  if (!loan) return 0;
  const applicant = `${loan.user.firstName} ${loan.user.lastName}`.trim();
  let sent = 0;
  for (const g of loan.guarantors) {
    if (onlyGuarantorId && g.id !== onlyGuarantorId) continue;
    if (g.status !== 'invited') continue;
    // A copy of a KYC guarantor: the invite goes from (and is answered on) the KYC row.
    const row = g.sourceGuarantorId ? await prisma.guarantor.findUnique({ where: { id: g.sourceGuarantorId } }) : g;
    if (!row || row.status !== 'invited' || !(row.phone || row.email)) continue;
    if (await deliverInvite(row, applicant, loan.bike?.name ?? null)) sent++;
  }
  logger.info({ loanId, sent }, 'Guarantor invites sent');
  return sent;
}

/** Fields a guarantor fills in on their link: copied to every loan that uses them. */
const ANSWER_FIELDS = [
  'status', 'fullName', 'phone', 'relationship', 'occupation', 'address', 'ninEncrypted', 'ninLast4', 'ninVerified',
  'ninNameOnRecord', 'ninCheckedAt', 'idDocumentUrl', 'photoUrl', 'addressProofUrl', 'workplaceProofUrl',
  'addressProofStatus', 'consentText', 'acceptedAt', 'respondedAt',
] as const satisfies readonly (keyof Guarantor)[];

export function answerFields(g: Guarantor): Prisma.GuarantorUpdateManyMutationInput {
  return Object.fromEntries(ANSWER_FIELDS.map((k) => [k, g[k]])) as Prisma.GuarantorUpdateManyMutationInput;
}

/** A loan's guarantors are verified once every one has accepted with a checked NIN. */
export async function refreshLoanGuarantorsVerified(loanId: string) {
  const all = await prisma.guarantor.findMany({ where: { loanId }, select: { status: true, ninVerified: true } });
  if (all.length && all.every((x) => x.status === 'accepted' && x.ninVerified)) {
    await prisma.loan.update({ where: { id: loanId }, data: { guarantorsVerified: true } });
  }
}

/**
 * After a guarantor answers on their link, copy the answer to loan copies of them
 * (or, for a loan row, nothing else) and refresh those loans' "guarantors verified".
 */
export async function syncGuarantorAnswer(guarantorId: string) {
  const g = await prisma.guarantor.findUnique({ where: { id: guarantorId } });
  if (!g) return;
  await prisma.guarantor.updateMany({ where: { sourceGuarantorId: g.id }, data: answerFields(g) });
  const loanIds = new Set<string>();
  if (g.loanId) loanIds.add(g.loanId);
  const copies = await prisma.guarantor.findMany({ where: { sourceGuarantorId: g.id }, select: { loanId: true } });
  for (const c of copies) if (c.loanId) loanIds.add(c.loanId);
  for (const id of loanIds) await refreshLoanGuarantorsVerified(id);
}

/** Applications still being decided: a change of guarantor in the app is copied onto these. */
const OPEN_LOANS = ['pending', 'under_review', 'approved'] as const;

/** Clears a guarantor's answers (a different person now takes their place). */
export const CLEARED_ANSWERS = {
  occupation: null, address: null, ninEncrypted: null, ninLast4: null, ninVerified: false, ninNameOnRecord: null, ninCheckedAt: null,
  idDocumentUrl: null, photoUrl: null, addressProofUrl: null, workplaceProofUrl: null, addressProofStatus: null, consentText: null,
  acceptedAt: null, respondedAt: null, signatureUrl: null,
} satisfies Prisma.GuarantorUpdateManyMutationInput;

/**
 * The customer changed a guarantor in the app (the KYC row): copy the new person onto every
 * open application that uses them, so staff see the same guarantor and link as the customer.
 * Returns how many application copies were updated.
 */
export async function syncKycGuarantorToLoans(kycGuarantorId: string): Promise<number> {
  const g = await prisma.guarantor.findUnique({ where: { id: kycGuarantorId } });
  if (!g || g.loanId) return 0;
  const copies = await prisma.guarantor.findMany({
    where: { sourceGuarantorId: g.id, loan: { status: { in: [...OPEN_LOANS] } } },
    select: { id: true, loanId: true },
  });
  if (!copies.length) return 0;
  await prisma.guarantor.updateMany({
    where: { id: { in: copies.map((c) => c.id) } },
    data: { ...answerFields(g), email: g.email, kind: g.kind, jobType: g.jobType, invitedAt: g.invitedAt, signatureUrl: g.signatureUrl },
  });
  for (const loanId of new Set(copies.map((c) => c.loanId).filter((x): x is string => !!x))) {
    if (g.status === 'accepted' && g.ninVerified) await refreshLoanGuarantorsVerified(loanId);
    else await prisma.loan.update({ where: { id: loanId }, data: { guarantorsVerified: false } });
  }
  return copies.length;
}

/**
 * An open application's guarantor copies that no longer match the customer's guarantor
 * (changed in the app before copies were kept in step): bring them up to date.
 */
export async function repairLoanGuarantorCopies(loanId: string): Promise<number> {
  const copies = await prisma.guarantor.findMany({
    where: { loanId, sourceGuarantorId: { not: null }, loan: { status: { in: [...OPEN_LOANS] } } },
    select: { sourceGuarantorId: true, fullName: true, phone: true, status: true },
  });
  let fixed = 0;
  for (const c of copies) {
    const src = await prisma.guarantor.findUnique({ where: { id: c.sourceGuarantorId! }, select: { fullName: true, phone: true, status: true } });
    if (src && (src.fullName !== c.fullName || src.phone !== c.phone || src.status !== c.status)) fixed += await syncKycGuarantorToLoans(c.sourceGuarantorId!);
  }
  return fixed;
}

/**
 * The customer's guarantors: the ones added in KYC, or (customers who applied before
 * guarantors moved into KYC) the ones on their most recent application.
 */
export async function customerGuarantors(db: Prisma.TransactionClient | typeof prisma, userId: string): Promise<Guarantor[]> {
  const kyc = await db.guarantor.findMany({ where: { applicantUserId: userId, loanId: null }, orderBy: { createdAt: 'asc' } });
  if (kyc.length) return kyc;
  const latest = await db.loan.findFirst({
    where: { userId, guarantors: { some: {} } },
    orderBy: { createdAt: 'desc' },
    select: { guarantors: { orderBy: { createdAt: 'asc' } } },
  });
  return latest?.guarantors ?? [];
}

/**
 * Copy the customer's guarantors onto a new loan (inside its transaction), so they answer once.
 * Returns how many were copied, and whether they are all already verified.
 */
export async function copyKycGuarantorsToLoan(tx: Prisma.TransactionClient, userId: string, loanId: string) {
  const kyc = (await customerGuarantors(tx, userId)).filter((g) => g.status !== 'declined');
  for (const g of kyc) {
    await tx.guarantor.create({
      data: {
        loanId,
        applicantUserId: userId,
        // Point at the row that holds the link (a copy of a copy points at the original).
        sourceGuarantorId: g.sourceGuarantorId ?? g.id,
        email: g.email,
        kind: g.kind,
        jobType: g.jobType,
        invitedAt: g.invitedAt,
        ...(answerFields(g) as Omit<Prisma.GuarantorUncheckedCreateInput, 'loanId' | 'applicantUserId'>),
      } as Prisma.GuarantorUncheckedCreateInput,
    });
  }
  return { copied: kyc.length, allVerified: kyc.length >= 2 && kyc.every((g) => g.status === 'accepted' && g.ninVerified) };
}
