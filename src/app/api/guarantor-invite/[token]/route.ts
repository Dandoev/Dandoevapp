import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limiter';
import { uploadPrivateFile, UploadRejectedError } from '@/lib/storage';
import { guarantorKind } from '@/lib/guarantor-invites';
import { enqueueNotification } from '@/lib/queue';
import { frequencyOf } from '@/lib/loan-terms';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

type Params = { params: Promise<{ token: string }> };

const CONSENT = 'I confirm the information I have given is accurate. I agree to guarantee this payment plan: if the customer does not pay, DandoEV may contact me and I may be asked to pay the amount owed.';

const ip = (req: NextRequest) => req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';

async function findInvite(token: string) {
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return null;
  return prisma.guarantor.findUnique({
    where: { inviteToken: token },
    include: {
      loan: {
        select: {
          id: true, status: true, tenure: true, monthlyRepayment: true, repaymentIntervalDays: true, userId: true,
          bike: { select: { name: true } },
          user: { select: { firstName: true, lastName: true } },
        },
      },
    },
  });
}

/** GET /api/guarantor-invite/:token — what the guarantor is being asked to agree to. */
export async function GET(req: NextRequest, { params }: Params) {
  const limited = await checkRateLimit(`ginvite:${ip(req)}`, RATE_LIMITS.API_PUBLIC);
  if (!limited.allowed) return rateLimitResponse(limited);

  const g = await findInvite((await params).token);
  if (!g) return NextResponse.json({ error: 'This invite link is not valid.' }, { status: 404 });
  const expired = !!g.inviteExpiresAt && g.inviteExpiresAt < new Date() && g.status === 'invited';
  const closed = ['rejected', 'completed', 'defaulted'].includes(g.loan.status);

  return NextResponse.json({
    success: true,
    data: {
      // Only the applicant's first name and initial: the link travels by SMS.
      applicant: `${g.loan.user.firstName} ${g.loan.user.lastName.charAt(0)}.`,
      bikeName: g.loan.bike?.name ?? 'DandoEV bike',
      installmentAmount: Number(g.loan.monthlyRepayment ?? 0),
      frequency: frequencyOf(g.loan.repaymentIntervalDays).label,
      tenure: g.loan.tenure,
      guarantor: { fullName: g.fullName, relationship: g.relationship, kind: guarantorKind(g.relationship) },
      status: g.status,
      expired,
      closed,
      consentText: CONSENT,
    },
  });
}

/**
 * POST /api/guarantor-invite/:token  (multipart)
 *   decision=accept: fullName, phone, relationship, occupation?, idDocument (image/PDF), consent=true
 *   decision=decline
 */
export async function POST(req: NextRequest, { params }: Params) {
  const limited = await checkRateLimit(`ginvite-post:${ip(req)}`, { maxRequests: 10, windowSeconds: 3600 });
  if (!limited.allowed) return rateLimitResponse(limited);

  const g = await findInvite((await params).token);
  if (!g) return NextResponse.json({ error: 'This invite link is not valid.' }, { status: 404 });
  if (g.status !== 'invited') return NextResponse.json({ error: 'You have already responded to this request.' }, { status: 409 });
  if (g.inviteExpiresAt && g.inviteExpiresAt < new Date()) return NextResponse.json({ error: 'This link has expired. Ask the customer to send a new one.' }, { status: 410 });
  if (['rejected', 'completed', 'defaulted'].includes(g.loan.status)) return NextResponse.json({ error: 'This application is closed.' }, { status: 410 });

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: 'Invalid form.' }, { status: 400 });
  const decision = form.get('decision');
  const log = logger.child({ route: 'guarantor-invite', guarantorId: g.id, loanId: g.loan.id });
  const applicantNotice = (title: string, message: string) =>
    enqueueNotification({ userId: g.loan.userId, type: 'guarantor_update', title, message, channels: ['push', 'email'] }).catch(() => null);

  if (decision === 'decline') {
    const done = await prisma.guarantor.updateMany({ where: { id: g.id, status: 'invited' }, data: { status: 'declined', respondedAt: new Date() } });
    if (done.count) {
      await applicantNotice('A guarantor declined', `${g.fullName} declined to be your guarantor. Please add another guarantor in the app.`);
      log.info('Guarantor declined');
    }
    return NextResponse.json({ success: true, data: { status: 'declined' } });
  }
  if (decision !== 'accept') return NextResponse.json({ error: 'Choose accept or decline.' }, { status: 400 });

  const text = (k: string, max: number) => String(form.get(k) ?? '').trim().slice(0, max);
  const fullName = text('fullName', 200);
  const phone = text('phone', 20).replace(/[^\d+]/g, '');
  const relationship = text('relationship', 50) || g.relationship || '';
  const occupation = text('occupation', 200);
  const file = form.get('idDocument');
  const kind = guarantorKind(g.relationship);

  const errors: Record<string, string> = {};
  if (fullName.length < 3) errors.fullName = 'Enter your full name as it appears on your ID.';
  if (!/^\+?\d{10,14}$/.test(phone)) errors.phone = 'Enter a valid phone number.';
  if (relationship.length < 2) errors.relationship = 'Choose your relationship to the customer.';
  if (kind === 'civil_servant' && occupation.length < 2) errors.occupation = 'Enter your ministry, agency or employer.';
  if (!(file instanceof File) || file.size === 0) errors.idDocument = kind === 'civil_servant' ? 'Upload your work ID or employment letter.' : 'Upload your national ID.';
  if (form.get('consent') !== 'true') errors.consent = 'Please agree to the guarantor terms.';
  if (Object.keys(errors).length) return NextResponse.json({ error: Object.values(errors)[0], fields: errors }, { status: 422 });

  let stored: string;
  try {
    ({ stored } = await uploadPrivateFile(Buffer.from(await (file as File).arrayBuffer()), `guarantors/${g.loan.id}/${g.id}`, {
      allowed: ['image', 'pdf'],
      maxBytes: 8 * 1024 * 1024,
      label: 'ID document',
    }));
  } catch (err) {
    if (err instanceof UploadRejectedError) return NextResponse.json({ error: err.message, fields: { idDocument: err.message } }, { status: 422 });
    log.error({ error: (err as Error).message }, 'Guarantor ID upload failed');
    return NextResponse.json({ error: 'We could not save your document. Please try again.' }, { status: 503 });
  }

  const done = await prisma.guarantor.updateMany({
    where: { id: g.id, status: 'invited' },
    data: {
      status: 'accepted',
      fullName,
      phone,
      relationship,
      occupation: occupation || null,
      idDocumentUrl: stored,
      consentText: CONSENT,
      acceptedAt: new Date(),
      respondedAt: new Date(),
    },
  });
  if (!done.count) return NextResponse.json({ error: 'You have already responded to this request.' }, { status: 409 });

  // Staff still review the ID; guarantorsVerified is set by an admin, not here.
  await applicantNotice('A guarantor accepted', `${fullName} accepted to be your guarantor.`);
  log.info('Guarantor accepted');
  return NextResponse.json({ success: true, data: { status: 'accepted' } });
}
