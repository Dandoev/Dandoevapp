// Guarantor invites: each guarantor gets a private link (/guarantor-invite/<token>) by
// SMS, WhatsApp and email, where they confirm their details, upload their ID and accept.
import crypto from 'crypto';
import prisma from './prisma';
import logger from './logger';
import { enqueueNotification } from './queue';

export const INVITE_DAYS = 14;

export const newInviteToken = () => crypto.randomBytes(24).toString('base64url');

/** Every application has two guarantors: one family member or friend, and one working person. */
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

/**
 * The link the customer can share with a guarantor themselves (WhatsApp, SMS, copy).
 * An expired link is replaced with a new one. Null once the guarantor has answered.
 */
export async function shareableInviteLink(g: { id: string; status: string; inviteToken: string | null; inviteExpiresAt: Date | null }) {
  if (g.status !== 'invited') return null;
  let token = g.inviteToken;
  if (!token || !g.inviteExpiresAt || g.inviteExpiresAt < new Date()) {
    token = newInviteToken();
    await prisma.guarantor.update({ where: { id: g.id }, data: { inviteToken: token, inviteExpiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000) } });
  }
  return inviteUrl(token);
}

/** The message that goes with a shared link. */
export const inviteShareMessage = (guarantorName: string, applicant: string, link: string) =>
  `Hello ${guarantorName.split(' ')[0]}, I named you as my guarantor for a DandoEV bike payment plan. Please open this link to fill in your details (name, photo, NIN and documents) and submit: ${link}\n— ${applicant}`;

/** Send (or re-send) invites to every guarantor on a loan who hasn't answered yet. */
export async function sendGuarantorInvites(loanId: string, onlyGuarantorId?: string) {
  const loan = await prisma.loan.findUnique({
    where: { id: loanId },
    select: { userId: true, user: { select: { firstName: true, lastName: true } }, bike: { select: { name: true } }, guarantors: true },
  });
  if (!loan) return 0;
  let sent = 0;
  for (const g of loan.guarantors) {
    if (onlyGuarantorId && g.id !== onlyGuarantorId) continue;
    if (g.status !== 'invited' || !(g.phone || g.email)) continue;
    // Refresh an expired link.
    let token = g.inviteToken;
    if (!token || !g.inviteExpiresAt || g.inviteExpiresAt < new Date()) {
      token = newInviteToken();
      await prisma.guarantor.update({ where: { id: g.id }, data: { inviteToken: token, inviteExpiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000) } });
    }
    const applicant = `${loan.user.firstName} ${loan.user.lastName}`.trim();
    await enqueueNotification({
      userId: loan.userId,
      type: 'guarantor_invite',
      title: `${applicant} asked you to be their guarantor`,
      message: `Hello ${g.fullName.split(' ')[0]}, ${applicant} named you as a guarantor for a ${loan.bike?.name ?? 'DandoEV bike'} payment plan. Please review and respond here: ${inviteUrl(token)} (link valid ${INVITE_DAYS} days).`,
      channels: ['sms', 'whatsapp', 'email'],
      to: { phone: g.phone, email: g.email },
    });
    await prisma.guarantor.update({ where: { id: g.id }, data: { invitedAt: new Date() } });
    sent++;
  }
  logger.info({ loanId, sent }, 'Guarantor invites sent');
  return sent;
}
