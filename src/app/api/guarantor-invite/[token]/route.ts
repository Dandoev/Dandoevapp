import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, rateLimitResponse, RATE_LIMITS } from '@/lib/rate-limiter';
import { uploadPrivateFile, UploadRejectedError } from '@/lib/storage';
import { guarantorKind } from '@/lib/guarantor-invites';
import { bytidConfig, bytidReference, lookupFullName, lookupIdNumber, lookupNameMatches, verifyAddressDocument } from '@/lib/bytid';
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
      guarantor: { fullName: g.fullName, relationship: g.relationship, kind: guarantorKind(g), jobType: g.jobType },
      status: g.status,
      expired,
      closed,
      consentText: CONSENT,
    },
  });
}

/**
 * POST /api/guarantor-invite/:token  (multipart)
 *   decision=accept: fullName, phone, relationship, nin, address, state, occupation (workplace),
 *                    addressProof (photo), workplaceProof (photo/PDF), idDocument? , consent=true
 *   The NIN and proof of address are checked automatically with Bytid.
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
  const fileOf = (k: string) => { const v = form.get(k); return v instanceof File && v.size > 0 ? v : null; };
  const fullName = text('fullName', 200);
  const phone = text('phone', 20).replace(/[^\d+]/g, '');
  const relationship = text('relationship', 50) || g.relationship || '';
  const nin = text('nin', 20).replace(/\D/g, '');
  const address = text('address', 300);
  const state = text('state', 60);
  const workplace = text('occupation', 200) || text('workplace', 200);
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
  if (!addressProof) errors.addressProof = 'Add a photo of a utility bill or bank statement with your address.';
  if (!workplaceProof) errors.workplaceProof = 'Add a photo of your work ID, staff letter or shop/business document.';
  if (form.get('consent') !== 'true') errors.consent = 'Please agree to the guarantor terms.';
  if (Object.keys(errors).length) return NextResponse.json({ error: Object.values(errors)[0], fields: errors }, { status: 422 });

  // ---- NIN: checked automatically with Bytid, name must match ----
  const [firstName, ...rest] = fullName.split(/\s+/);
  const lastName = rest[rest.length - 1] ?? '';
  let ninVerified = false;
  let ninNameOnRecord: string | null = null;
  if ((await bytidConfig()).enabled) {
    const ninLimit = await checkRateLimit(`ginvite-nin:${g.id}`, { maxRequests: 4, windowSeconds: 86_400 });
    if (!ninLimit.allowed) return rateLimitResponse(ninLimit);
    try {
      const r = await lookupIdNumber('nin', { idNumber: nin, reference: bytidReference('gnin', `${g.id.slice(0, 12)}${Date.now()}`), firstName, lastName });
      if (r.status === 'failed') return NextResponse.json({ error: 'The NIN office is not answering right now. Please try again in a few minutes.' }, { status: 503 });
      if (r.status === 'not_found') return NextResponse.json({ error: "We couldn't find this NIN. Check the 11 numbers.", fields: { nin: "We couldn't find this NIN." } }, { status: 422 });
      ninNameOnRecord = lookupFullName(r);
      if (!lookupNameMatches(r, firstName, lastName)) {
        return NextResponse.json({ error: 'The name on this NIN is not the name you typed. Type your name exactly as it is on your NIN.', fields: { fullName: 'Not the same as the name on your NIN.' } }, { status: 422 });
      }
      ninVerified = true;
    } catch (err) {
      log.error({ error: (err as Error).message }, 'Guarantor NIN check failed');
      return NextResponse.json({ error: 'We could not check your NIN just now. Please try again in a few minutes.' }, { status: 503 });
    }
  }

  // ---- Files: private storage ----
  const folder = `guarantors/${g.loan.id}/${g.id}`;
  const save = async (file: File, label: string, allowed: ('image' | 'pdf')[]) => {
    const buffer = Buffer.from(await file.arrayBuffer());
    const { stored } = await uploadPrivateFile(buffer, folder, { allowed, maxBytes: 8 * 1024 * 1024, label });
    return { stored, buffer };
  };
  let idStored: string | null = null;
  let addressStored: { stored: string; buffer: Buffer };
  let workplaceStored: string;
  try {
    addressStored = await save(addressProof!, 'Proof of address', ['image']);
    workplaceStored = (await save(workplaceProof!, 'Proof of workplace', ['image', 'pdf'])).stored;
    if (idDocument) idStored = (await save(idDocument, 'ID document', ['image', 'pdf'])).stored;
  } catch (err) {
    if (err instanceof UploadRejectedError) return NextResponse.json({ error: err.message }, { status: 422 });
    log.error({ error: (err as Error).message }, 'Guarantor upload failed');
    return NextResponse.json({ error: 'We could not save your documents. Please try again.' }, { status: 503 });
  }

  // ---- Proof of address: checked automatically with Bytid ----
  let addressProofStatus: string | null = null;
  if ((await bytidConfig()).enabled) {
    try {
      const r = await verifyAddressDocument({
        frontImage: addressStored.buffer.toString('base64'), address, state, name: fullName, reference: bytidReference('gaddr', `${g.id.slice(0, 12)}${Date.now()}`),
      });
      addressProofStatus = r.status;
      if (r.status === 'unreadable') {
        return NextResponse.json({ error: 'The photo of your bill is not clear. Take it again in good light, with the whole page showing.', fields: { addressProof: 'Not clear. Take it again.' } }, { status: 422 });
      }
      if (r.status === 'failed' && r.checks?.recency === false) {
        return NextResponse.json({ error: 'This bill is too old. Use one from the last 3 months.', fields: { addressProof: 'Too old.' } }, { status: 422 });
      }
    } catch (err) {
      log.error({ error: (err as Error).message }, 'Guarantor address document check failed');
    }
  }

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
      addressProofUrl: addressStored.stored,
      workplaceProofUrl: workplaceStored,
      addressProofStatus,
      consentText: CONSENT,
      acceptedAt: new Date(),
      respondedAt: new Date(),
    },
  });
  if (!done.count) return NextResponse.json({ error: 'You have already responded to this request.' }, { status: 409 });

  // No staff review: once every guarantor has accepted with a verified NIN, the loan's guarantors are verified.
  const all = await prisma.guarantor.findMany({ where: { loanId: g.loan.id }, select: { status: true, ninVerified: true } });
  if (all.length && all.every((x) => x.status === 'accepted' && x.ninVerified)) {
    await prisma.loan.update({ where: { id: g.loan.id }, data: { guarantorsVerified: true } });
  }

  await applicantNotice('A guarantor accepted', `${fullName} accepted to be your guarantor.`);
  log.info({ ninVerified, addressProofStatus }, 'Guarantor accepted');
  return NextResponse.json({ success: true, data: { status: 'accepted', ninVerified } });
}
