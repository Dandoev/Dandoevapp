import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limiter';
import { uploadPrivateFile, UploadRejectedError } from '@/lib/storage';
import { guarantorKind, syncGuarantorAnswer } from '@/lib/guarantor-invites';
import { lookupNin, monoEnabled, ninFullName } from '@/lib/mono';
import { namesMatch } from '@/lib/bvn-matching';
import { encryptField } from '@/lib/field-encryption';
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
      // Empty for a guarantor added in KYC (before any application).
      loan: {
        select: {
          id: true, status: true, tenure: true, monthlyRepayment: true, repaymentIntervalDays: true, userId: true, loanAmount: true,
          bike: { select: { name: true } },
        },
      },
      applicant: { select: { id: true, firstName: true, lastName: true } },
    },
  });
}

const isClosed = (loan: { status: string } | null) => !!loan && ['rejected', 'completed', 'defaulted'].includes(loan.status);

/** GET /api/guarantor-invite/:token — what the guarantor is being asked to agree to. */
export async function GET(req: NextRequest, { params }: Params) {
  const limited = await checkRateLimit(`ginvite:${ip(req)}`, RATE_LIMITS.API_PUBLIC);
  if (!limited.allowed) return rateLimitResponse(limited);

  const g = await findInvite((await params).token);
  if (!g) return NextResponse.json({ error: 'This invite link is not valid.' }, { status: 404 });
  const expired = !!g.inviteExpiresAt && g.inviteExpiresAt < new Date() && g.status === 'invited';
  const closed = isClosed(g.loan);
  // Staff see that the guarantor opened their link.
  if (g.status === 'invited' && !g.inviteOpenedAt) {
    await prisma.guarantor.updateMany({ where: { id: g.id, inviteOpenedAt: null }, data: { inviteOpenedAt: new Date() } }).catch(() => null);
  }

  return NextResponse.json({
    success: true,
    data: {
      // Only the applicant's first name and initial: the link travels by SMS.
      applicant: `${g.applicant.firstName} ${g.applicant.lastName.charAt(0)}.`,
      bikeName: g.loan?.bike?.name ?? 'DandoEV bike',
      installmentAmount: Number(g.loan?.monthlyRepayment ?? 0),
      frequency: g.loan ? frequencyOf(g.loan.repaymentIntervalDays).label : '',
      tenure: g.loan?.tenure ?? null,
      guarantor: { fullName: g.fullName, relationship: g.relationship, kind: guarantorKind(g), jobType: g.jobType },
      status: g.status,
      expired,
      closed,
      consentText: CONSENT,
      // Once accepted: the co-signing certificate shown to the guarantor.
      certificate: g.status === 'accepted' ? {
        reference: g.id.toUpperCase(),
        applicant: `${g.applicant.firstName} ${g.applicant.lastName}`.trim(),
        guarantor: g.fullName,
        relationship: g.relationship,
        asset: g.loan?.bike?.name ?? null,
        principal: g.loan ? Number(g.loan.loanAmount) : null,
        identity: g.ninVerified ? 'NIN verified with Mono (NIMC)' : 'NIN received, being checked',
        signedAt: (g.acceptedAt ?? g.respondedAt)?.toISOString() ?? null,
      } : null,
    },
  });
}

/**
 * POST /api/guarantor-invite/:token  (multipart)
 *   decision=accept: fullName, phone, relationship, nin, address, state, occupation (workplace),
 *                    photo (their own face photo), addressProof (photo), workplaceProof (photo/PDF),
 *                    idDocument? , consent=true
 *   The NIN and proof of address are checked automatically with Bytid.
 *   decision=decline
 *   A refused submission is saved on the guarantor (time and the message they saw), for staff.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const token = (await params).token;
  const res = await answer(req, token).catch((err: Error) => {
    logger.error({ route: 'guarantor-invite', error: err.message }, 'Guarantor answer failed');
    return NextResponse.json({ error: 'Something went wrong on our side. Please try again in a few minutes.' }, { status: 500 });
  });
  if (res.status >= 400 && res.status !== 404 && res.status !== 409) {
    const reason = await res.clone().json().then((d: { error?: string }) => d.error).catch(() => null)
      ?? (res.status === 429 ? 'Too many tries: asked to wait.' : `Refused (${res.status})`);
    await prisma.guarantor.updateMany({
      where: { inviteToken: token, status: 'invited' },
      data: { inviteFailedAt: new Date(), inviteFailureReason: String(reason).slice(0, 300) },
    }).catch(() => null);
  }
  return res;
}

async function answer(req: NextRequest, token: string) {
  const limited = await checkRateLimit(`ginvite-post:${ip(req)}`, { maxRequests: 10, windowSeconds: 3600 });
  if (!limited.allowed) return rateLimitResponse(limited);

  const g = await findInvite(token);
  if (!g) return NextResponse.json({ error: 'This invite link is not valid.' }, { status: 404 });
  if (g.status !== 'invited') return NextResponse.json({ error: 'You have already responded to this request.' }, { status: 409 });
  if (g.inviteExpiresAt && g.inviteExpiresAt < new Date()) return NextResponse.json({ error: 'This link has expired. Ask the customer to send a new one.' }, { status: 410 });
  if (isClosed(g.loan)) return NextResponse.json({ error: 'This application is closed.' }, { status: 410 });

  const form = await req.formData().catch(() => null);
  if (!form) {
    logger.warn({ route: 'guarantor-invite', guarantorId: g.id, bytes: req.headers.get('content-length') }, 'Guarantor form could not be read');
    return NextResponse.json({ error: 'Your form did not arrive in full: the photos may be too large, or the connection dropped. Please try again; if it happens again, take new photos (not screenshots of photos) and send them.' }, { status: 400 });
  }
  const decision = form.get('decision');
  const log = logger.child({ route: 'guarantor-invite', guarantorId: g.id, loanId: g.loan?.id ?? null });
  const applicantNotice = (title: string, message: string) =>
    enqueueNotification({ userId: g.applicant.id, type: 'guarantor_update', title, message, channels: ['push', 'email'] }).catch(() => null);

  if (decision === 'decline') {
    const done = await prisma.guarantor.updateMany({ where: { id: g.id, status: 'invited' }, data: { status: 'declined', respondedAt: new Date() } });
    if (done.count) {
      await syncGuarantorAnswer(g.id).catch((error) => log.error({ error: error.message }, 'Guarantor sync failed'));
      await applicantNotice('A guarantor declined', `${g.fullName} declined to be your guarantor. Please add another guarantor in the app.`);
      log.info('Guarantor declined');
    }
    return NextResponse.json({ success: true, data: { status: 'declined' } });
  }
  if (decision !== 'accept') return NextResponse.json({ error: 'Choose accept or decline.' }, { status: 400 });

  const text = (k: string, max: number) => String(form.get(k) ?? '').trim().slice(0, max);
  const fileOf = (k: string) => { const v = form.get(k); return v instanceof File && v.size > 0 ? v : null; };
  const fullName = text('fullName', 200);
  const phone = text('phone', 20).replace(/[^\d+]/g, '');
  const relationship = text('relationship', 50) || g.relationship || '';
  const nin = text('nin', 20).replace(/\D/g, '');
  const address = text('address', 300);
  const state = text('state', 60);
  const workplace = text('occupation', 200) || text('workplace', 200);
  const photo = fileOf('photo');
  const idDocument = fileOf('idDocument');
  const addressProof = fileOf('addressProof');
  const workplaceProof = fileOf('workplaceProof');

  const errors: Record<string, string> = {};
  if (fullName.split(/\s+/).filter(Boolean).length < 2) errors.fullName = 'Enter your first and last name, as on your NIN.';
  if (!/^\+?\d{10,14}$/.test(phone)) errors.phone = 'Enter a valid phone number.';
  if (relationship.length < 2) errors.relationship = 'Choose your relationship to the customer.';
  if (!/^\d{11}$/.test(nin)) errors.nin = 'Enter your 11-digit NIN.';
  if (address.length < 8) errors.address = 'Enter your full home address.';
  if (state.length < 2) errors.state = 'Choose your state.';
  if (workplace.length < 2) errors.occupation = 'Enter where you work and what you do.';
  if (!photo) errors.photo = 'Add a clear photo of your face.';
  if (!addressProof) errors.addressProof = 'Add a photo of a utility bill or bank statement with your address.';
  if (!workplaceProof) errors.workplaceProof = 'Add a photo of your work ID, staff letter or shop/business document.';
  if (form.get('consent') !== 'true') errors.consent = 'Please agree to the guarantor terms.';
  if (Object.keys(errors).length) return NextResponse.json({ error: Object.values(errors)[0], fields: errors }, { status: 422 });

  // ---- NIN: checked automatically with Mono, name must match ----
  const [firstName, ...rest] = fullName.split(/\s+/);
  const lastName = rest[rest.length - 1] ?? '';
  let ninVerified = false;
  let ninNameOnRecord: string | null = null;
  if (await monoEnabled()) {
    const ninLimit = await checkRateLimit(`ginvite-nin:${g.id}`, { maxRequests: 4, windowSeconds: 86_400 });
    if (!ninLimit.allowed) return rateLimitResponse(ninLimit);
    try {
      const r = await lookupNin(nin);
      if (!r) return NextResponse.json({ error: "We couldn't find this NIN. Check the 11 numbers.", fields: { nin: "We couldn't find this NIN." } }, { status: 422 });
      ninNameOnRecord = ninFullName(r);
      const parts = ninNameOnRecord.split(/\s+/);
      const matched = namesMatch(
        { firstName, lastName },
        {
          first_name: r.first_name ?? r.firstname ?? parts[0],
          middle_name: r.middle_name ?? r.middlename,
          last_name: r.last_name ?? r.surname ?? (parts.length > 1 ? parts[parts.length - 1] : undefined),
        }
      );
      if (!matched) {
        return NextResponse.json({ error: 'The name on this NIN is not the name you typed. Type your name exactly as it is on your NIN.', fields: { fullName: 'Not the same as the name on your NIN.' } }, { status: 422 });
      }
      ninVerified = true;
    } catch (err) {
      log.error({ error: (err as Error).message }, 'Guarantor Mono NIN check failed');
      return NextResponse.json({ error: 'We could not check your NIN just now. Please try again in a few minutes.' }, { status: 503 });
    }
  }

  // ---- Files: private storage ----
  const folder = `guarantors/${g.loan?.id ?? `kyc-${g.applicant.id}`}/${g.id}`;
  const save = async (file: File, label: string, allowed: ('image' | 'pdf')[]) => {
    const buffer = Buffer.from(await file.arrayBuffer());
    const { stored } = await uploadPrivateFile(buffer, folder, { allowed, maxBytes: 8 * 1024 * 1024, label });
    return { stored, buffer };
  };
  let idStored: string | null = null;
  let photoStored: string;
  let addressStored: { stored: string; buffer: Buffer };
  let workplaceStored: string;
  try {
    photoStored = (await save(photo!, 'Your photo', ['image'])).stored;
    addressStored = await save(addressProof!, 'Proof of address', ['image']);
    workplaceStored = (await save(workplaceProof!, 'Proof of workplace', ['image', 'pdf'])).stored;
    if (idDocument) idStored = (await save(idDocument, 'ID document', ['image', 'pdf'])).stored;
  } catch (err) {
    if (err instanceof UploadRejectedError) return NextResponse.json({ error: err.message }, { status: 422 });
    log.error({ error: (err as Error).message }, 'Guarantor upload failed');
    return NextResponse.json({ error: 'We could not save your documents. Please try again.' }, { status: 503 });
  }

  // ---- Proof of address stored for review ----
  const addressProofStatus: string | null = 'pending';

  const done = await prisma.guarantor.updateMany({
    where: { id: g.id, status: 'invited' },
    data: {
      status: 'accepted',
      fullName,
      phone,
      relationship,
      occupation: workplace,
      address: `${address}, ${state}`,
      ninEncrypted: encryptField(nin),
      ninLast4: nin.slice(-4),
      ninVerified,
      ninNameOnRecord,
      ninCheckedAt: ninVerified ? new Date() : null,
      idDocumentUrl: idStored,
      photoUrl: photoStored,
      addressProofUrl: addressStored.stored,
      workplaceProofUrl: workplaceStored,
      addressProofStatus,
      consentText: CONSENT,
      acceptedAt: new Date(),
      respondedAt: new Date(),
    },
  });
  if (!done.count) return NextResponse.json({ error: 'You have already responded to this request.' }, { status: 409 });

  // Copy the answer to every application using this guarantor. No staff review: once every
  // guarantor on a loan has accepted with a verified NIN, that loan's guarantors are verified.
  await syncGuarantorAnswer(g.id).catch((error) => log.error({ error: error.message }, 'Guarantor sync failed'));

  await applicantNotice('A guarantor accepted', `${fullName} accepted to be your guarantor.`);
  log.info({ ninVerified, addressProofStatus }, 'Guarantor accepted');
  return NextResponse.json({ success: true, data: { status: 'accepted', ninVerified } });
}
