import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import {
  CLEARED_ANSWERS, GUARANTOR_KIND_LABEL, INVITE_DAYS, syncKycGuarantorToLoans, guarantorKind, inviteShareMessage, newInviteToken,
  sendKycGuarantorInvites, shareableInviteLink,
} from '@/lib/guarantor-invites';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

// KYC step 6: the customer's two guarantors (one family member or friend, one working person).
// Added once; copied onto every application, so guarantors answer only once.

const nigerianPhone = z.string().trim().transform((v) => v.replace(/[^\d+]/g, '')).refine((v) => /^(\+?234|0)[789]\d{9}$/.test(v), 'Enter a valid Nigerian phone number.');

const guarantorSchema = z.object({
  fullName: z.string().trim().min(3, 'Enter their full name.').max(200).refine((v) => v.split(/\s+/).length >= 2, 'Enter their first and last name.'),
  phone: nigerianPhone,
  email: z.string().trim().email('Enter a valid email or leave it empty.').max(200).optional().or(z.literal('').transform(() => undefined)),
  relationship: z.string().trim().min(2, 'Choose how you know them.').max(50),
  kind: z.enum(['family_friend', 'professional']),
  jobType: z.string().trim().min(2).max(60).optional(),
});

const bodySchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('save'),
    guarantors: z.array(guarantorSchema).length(2, 'Add 2 guarantors.'),
    bikeName: z.string().trim().max(100).optional(),
  }).refine((b) => b.guarantors.some((g) => g.kind === 'family_friend') && b.guarantors.some((g) => g.kind === 'professional'),
    { message: 'Add one family member or friend, and one working person.', path: ['guarantors'] })
    .refine((b) => new Set(b.guarantors.map((g) => g.phone.slice(-10))).size === 2, { message: 'Your two guarantors need different phone numbers.', path: ['guarantors'] }),
  z.object({ action: z.literal('resend'), guarantorId: z.string().uuid() }),
]);

async function listFor(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true, phone: true } });
  const rows = await prisma.guarantor.findMany({ where: { applicantUserId: userId, loanId: null }, orderBy: { createdAt: 'asc' } });
  const applicant = `${user?.firstName ?? ''} ${user?.lastName ?? ''}`.trim();
  return Promise.all(rows.map(async (g) => {
    const link = await shareableInviteLink(g);
    const kind = guarantorKind(g);
    return {
      id: g.id,
      fullName: g.fullName,
      phone: g.phone,
      email: g.email,
      relationship: g.relationship,
      kind,
      kindLabel: GUARANTOR_KIND_LABEL[kind],
      jobType: g.jobType,
      status: g.status,
      ninVerified: g.ninVerified,
      invitedAt: g.invitedAt,
      respondedAt: g.respondedAt,
      inviteLink: link,
      shareMessage: link ? inviteShareMessage(g.fullName, applicant, link) : null,
    };
  }));
}

/** GET /api/kyc/guarantors — the customer's KYC guarantors with their status and share links. */
export const GET = withAuth(async (_req: NextRequest, ctx: ApiContext) => {
  return NextResponse.json({ success: true, data: { guarantors: await listFor(ctx.user.sub) } });
});

/**
 * POST /api/kyc/guarantors
 *   { action: 'save', guarantors: [2] }  add or change the two guarantors and text them their links.
 *     A guarantor who already accepted is kept; only ones still waiting or who declined are replaced.
 *   { action: 'resend', guarantorId }    text one guarantor their link again.
 */
export const POST = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const userId = ctx.user.sub;
  const log = logger.child({ route: 'kyc/guarantors', userId });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the guarantor details.' }, { status: 400 });
  const body = parsed.data;

  const limited = await checkRateLimit(`kyc-guarantors:${userId}`, { maxRequests: 12, windowSeconds: 3600 });
  if (!limited.allowed) return rateLimitResponse(limited);

  if (body.action === 'resend') {
    const g = await prisma.guarantor.findFirst({ where: { id: body.guarantorId, applicantUserId: userId, loanId: null } });
    if (!g) return NextResponse.json({ error: 'Guarantor not found.' }, { status: 404 });
    if (g.status !== 'invited') return NextResponse.json({ error: 'This guarantor has already answered.' }, { status: 409 });
    const sent = await sendKycGuarantorInvites(userId, g.id);
    if (!sent) return NextResponse.json({ error: 'We could not send the text. Check their number, or share the link yourself.' }, { status: 502 });
    return NextResponse.json({ success: true, message: 'Sent again.', data: { guarantors: await listFor(userId) } });
  }

  const me = await prisma.user.findUnique({ where: { id: userId }, select: { phone: true } });
  if (me?.phone && body.guarantors.some((g) => g.phone.slice(-10) === me.phone!.replace(/\D/g, '').slice(-10))) {
    return NextResponse.json({ error: "You can't be your own guarantor. Use someone else's number." }, { status: 400 });
  }

  const existing = await prisma.guarantor.findMany({ where: { applicantUserId: userId, loanId: null } });
  for (const input of body.guarantors) {
    const current = existing.find((g) => guarantorKind(g) === input.kind);
    if (current?.status === 'accepted') continue; // they already answered: keep them
    const details = {
      fullName: input.fullName,
      phone: input.phone,
      email: input.email ?? null,
      relationship: input.relationship,
      kind: input.kind,
      jobType: input.kind === 'professional' ? input.jobType ?? null : null,
    };
    if (current) {
      // Same person still waiting: update details, keep their link. A new person or one who declined: new link.
      const samePerson = current.status === 'invited' && current.phone?.slice(-10) === input.phone.slice(-10);
      await prisma.guarantor.update({
        where: { id: current.id },
        data: {
          ...details,
          ...(samePerson ? {} : {
            // A different person: their link is new and the previous person's answers are cleared.
            ...CLEARED_ANSWERS,
            status: 'invited', inviteToken: newInviteToken(), inviteExpiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
            invitedAt: null, respondedAt: null,
          }),
        },
      });
    } else {
      await prisma.guarantor.create({
        data: {
          ...details,
          applicantUserId: userId,
          loanId: null,
          status: 'invited',
          inviteToken: newInviteToken(),
          inviteExpiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000),
        },
      });
    }
  }

  // Text everyone still waiting who hasn't had a text yet (never blocks saving).
  const waiting = await prisma.guarantor.findMany({ where: { applicantUserId: userId, loanId: null, status: 'invited', invitedAt: null }, select: { id: true } });
  let sent = 0;
  for (const w of waiting) sent += await sendKycGuarantorInvites(userId, w.id, body.bikeName ?? null).catch(() => 0);
  // Keep open applications in step with the change (staff see the same guarantors and links).
  const kycRows = await prisma.guarantor.findMany({ where: { applicantUserId: userId, loanId: null }, select: { id: true } });
  let synced = 0;
  for (const r of kycRows) synced += await syncKycGuarantorToLoans(r.id).catch((e) => { log.error({ error: (e as Error).message }, 'Guarantor sync to application failed'); return 0; });
  log.info({ sent, waiting: waiting.length, synced }, 'KYC guarantors saved');

  return NextResponse.json({
    success: true,
    message: sent === waiting.length ? 'Saved. We have texted your guarantors their link.' : 'Saved. Some texts did not go out: share their link yourself below.',
    data: { guarantors: await listFor(userId) },
  });
});
