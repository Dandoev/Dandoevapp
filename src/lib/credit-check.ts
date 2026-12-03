// ============================================================
// Creditworthiness check (Mono) for a loan application
//
//   app        → POST /api/credit-check          creates the check, returns Mono's link page
//   customer   → logs in to their bank on that page
//   Mono       → mono.events.account_connected   we store the account id (matched by our ref)
//   Mono       → mono.events.account_updated     transactions ready: we ask for the assessment
//   Mono       → mono.events.account_credit_worthiness   the answer, stored for the loan review
//
// The result helps staff decide; it never approves or rejects a loan by itself.
// ============================================================
import crypto from 'crypto';
import prisma from './prisma';
import logger from './logger';
import { decryptField } from './field-encryption';
import { getSetting } from './integration-settings';
import {
  initiateAccountLink,
  requestCreditworthiness,
  type CreditworthinessResult,
} from './mono';

export type CreditCheckStatus = 'link_started' | 'bank_linked' | 'processing' | 'completed' | 'failed';

/** Loans still being decided can be checked. */
const CHECKABLE_LOAN_STATUSES = ['pending', 'under_review'];

export class CreditCheckError extends Error {
  constructor(message: string, public readonly status: number, public readonly code?: string) {
    super(message);
    this.name = 'CreditCheckError';
  }
}

/** The customer's BVN: from a verified BVN lookup first, else from their profile. */
async function bvnFor(userId: string): Promise<string | null> {
  const verified = await prisma.bvnVerification.findFirst({
    where: { userId, status: 'verified' },
    orderBy: { createdAt: 'desc' },
    select: { bvnEncrypted: true },
  });
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { bvn: true } });
  const encrypted = verified?.bvnEncrypted ?? user?.bvn ?? null;
  if (!encrypted) return null;
  try {
    const bvn = decryptField(encrypted);
    return /^\d{11}$/.test(bvn) ? bvn : null;
  } catch {
    return null;
  }
}

/** Where Mono sends the customer when they finish linking. */
function linkedRedirectUrl(ref: string) {
  const base = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
  if (!base) throw new CreditCheckError('NEXT_PUBLIC_APP_URL is not set, so Mono cannot send the customer back.', 503);
  return `${base}/bank-linked?ref=${encodeURIComponent(ref)}`;
}

/** Latest check on a loan, for the app's status display. */
export async function latestCheck(loanId: string) {
  return prisma.creditCheck.findFirst({ where: { loanId }, orderBy: { createdAt: 'desc' } });
}

/**
 * Starts a check: returns Mono's page where the customer links their bank.
 * If one is already under way or done for this loan, returns that instead.
 */
export async function startCreditCheck(userId: string, loanId: string): Promise<{ status: CreditCheckStatus; monoUrl?: string }> {
  const loan = await prisma.loan.findUnique({
    where: { id: loanId },
    select: { id: true, userId: true, status: true },
  });
  if (!loan || loan.userId !== userId) throw new CreditCheckError('Application not found.', 404);
  if (!CHECKABLE_LOAN_STATUSES.includes(loan.status)) {
    throw new CreditCheckError('This application has already been decided.', 409);
  }

  const existing = await latestCheck(loanId);
  if (existing && ['bank_linked', 'processing', 'completed'].includes(existing.status)) {
    return { status: existing.status as CreditCheckStatus };
  }

  if (!(await getSetting('MONO_SECRET_KEY'))) {
    throw new CreditCheckError('Bank linking is not set up yet.', 503);
  }
  if (!(await bvnFor(userId))) {
    throw new CreditCheckError('Verify your BVN first, then connect your bank.', 409, 'bvn_required');
  }

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true, email: true } });
  if (!user) throw new CreditCheckError('Account not found.', 404);

  const reference = `cw_${crypto.randomUUID()}`;
  const link = await initiateAccountLink({
    name: `${user.firstName} ${user.lastName}`.trim(),
    email: user.email,
    ref: reference,
    redirectUrl: linkedRedirectUrl(reference),
  });

  // A link page they closed without finishing is replaced by this one.
  await prisma.creditCheck.updateMany({
    where: { loanId, status: 'link_started' },
    data: { status: 'failed', message: 'Bank linking was not finished.', completedAt: new Date() },
  });
  await prisma.creditCheck.create({ data: { userId, loanId, reference, status: 'link_started' } });
  logger.info({ userId, loanId, reference }, 'Credit check started: customer linking bank');
  return { status: 'link_started', monoUrl: link.mono_url };
}

/** mono.events.account_connected: the customer linked an account on our page. */
export async function onAccountConnected(data: Record<string, any>) {
  const ref = data?.meta?.ref;
  const accountId = data?.id ?? data?.account?._id;
  if (!ref || !accountId) return;

  const check = await prisma.creditCheck.findUnique({ where: { reference: String(ref) } });
  if (!check) return; // a link made for something else

  await prisma.creditCheck.updateMany({
    where: { id: check.id, status: 'link_started' },
    data: { status: 'bank_linked', monoAccountId: String(accountId) },
  });
  await prisma.user.update({
    where: { id: check.userId },
    data: { monoAccountId: String(accountId), monoStatus: 'linked' },
  });

  // Usually PROCESSING here; if the data is already there, go straight on.
  if (isReady(data?.meta)) await requestAssessment(check.id);
}

/** mono.events.account_updated: Mono finished reading the account. */
export async function onAccountUpdated(data: Record<string, any>) {
  const account = data?.account ?? {};
  const accountId = account._id ? String(account._id) : null;
  const ref = data?.meta?.ref ? String(data.meta.ref) : null;

  const check = ref
    ? await prisma.creditCheck.findUnique({ where: { reference: ref } })
    : accountId
      ? await prisma.creditCheck.findFirst({ where: { monoAccountId: accountId, status: { in: ['link_started', 'bank_linked'] } }, orderBy: { createdAt: 'desc' } })
      : null;
  if (!check || !['link_started', 'bank_linked'].includes(check.status)) return;

  const accountNumber = account.accountNumber ? String(account.accountNumber) : '';
  await prisma.creditCheck.update({
    where: { id: check.id },
    data: {
      status: 'bank_linked',
      monoAccountId: accountId ?? check.monoAccountId,
      bankName: account.institution?.name ?? check.bankName,
      accountLast4: accountNumber ? accountNumber.slice(-4) : check.accountLast4,
    },
  });

  const dataStatus = String(data?.meta?.data_status ?? '').toUpperCase();
  if (isReady(data?.meta)) {
    await requestAssessment(check.id);
  } else if (dataStatus === 'UNAVAILABLE' || dataStatus === 'FAILED') {
    await fail(check.id, "Mono couldn't read the transactions on this bank account.");
  }
}

/** Transactions are available (fully, or partly with transactions included). */
function isReady(meta: Record<string, any> | undefined) {
  const status = String(meta?.data_status ?? '').toUpperCase();
  if (status === 'AVAILABLE') return true;
  if (status === 'PARTIAL') {
    const got: unknown = meta?.retrieved_data;
    return !Array.isArray(got) || got.includes('transactions');
  }
  return false;
}

/** Sends the assessment request to Mono, once per attempt. */
export async function requestAssessment(checkId: string) {
  // Claim it: only one webhook gets to ask Mono (each request is billed).
  const claimed = await prisma.creditCheck.updateMany({
    where: { id: checkId, status: 'bank_linked', monoAccountId: { not: null } },
    data: { status: 'processing', requestedAt: new Date() },
  });
  if (claimed.count === 0) return;

  const check = await prisma.creditCheck.findUniqueOrThrow({
    where: { id: checkId },
    include: { loan: { select: { loanAmount: true, interestRate: true, tenure: true } } },
  });
  const bvn = await bvnFor(check.userId);
  if (!bvn) return fail(checkId, 'No verified BVN on file.');

  const principalKobo = Math.round(Number(check.loan.loanAmount) * 100);
  const interestRate = Number(check.loan.interestRate);
  try {
    await requestCreditworthiness(check.monoAccountId!, {
      bvn,
      principalKobo,
      interestRate,
      termMonths: check.loan.tenure,
      runCreditCheck: check.bureauCheck,
    });
    await prisma.creditCheck.update({
      where: { id: checkId },
      data: { principalKobo: BigInt(principalKobo), interestRate, term: check.loan.tenure },
    });
    logger.info({ checkId, bureau: check.bureauCheck }, 'Creditworthiness requested from Mono');
  } catch (error: any) {
    logger.error({ checkId, error: error.message }, 'Creditworthiness request failed');
    await fail(checkId, 'Mono did not accept the assessment request. Try running it again.');
  }
}

/** mono.events.account_credit_worthiness: Mono's answer. */
export async function onCreditworthiness(data: CreditworthinessResult) {
  if (!data?.account) return;
  const check = await prisma.creditCheck.findFirst({
    where: { monoAccountId: String(data.account), status: 'processing' },
    orderBy: { createdAt: 'desc' },
  });
  if (!check) {
    logger.warn({ account: data.account }, 'Creditworthiness result for no check in progress');
    return;
  }

  if (data.status !== 'successful') {
    const message = data.message || 'Mono could not complete the assessment.';
    // Many riders have no credit-bureau record. Assess on bank transactions alone instead.
    if (check.bureauCheck && /credit report/i.test(message)) {
      await prisma.creditCheck.update({
        where: { id: check.id },
        data: { status: 'bank_linked', bureauCheck: false, message: `Bureau: ${message}` },
      });
      await requestAssessment(check.id);
      return;
    }
    return fail(check.id, message);
  }

  const start = data.months_assessed?.start ? new Date(data.months_assessed.start) : null;
  const end = data.months_assessed?.end ? new Date(data.months_assessed.end) : null;
  const kobo = (n: unknown) => (typeof n === 'number' && Number.isFinite(n) ? BigInt(Math.round(n)) : null);

  await prisma.creditCheck.update({
    where: { id: check.id },
    data: {
      status: 'completed',
      canAfford: typeof data.summary?.can_afford === 'boolean' ? data.summary.can_afford : null,
      monthlyPaymentKobo: kobo(data.summary?.monthly_payment),
      totalDebtKobo: data.debt?.credit_check ? kobo(data.debt.total_debt) : null,
      debtByInstitution: data.debt?.debt_by_institution ?? undefined,
      assessedFrom: start && !isNaN(+start) ? start : null,
      assessedTo: end && !isNaN(+end) ? end : null,
      completedAt: new Date(),
    },
  });
  logger.info({ checkId: check.id, canAfford: data.summary?.can_afford }, 'Creditworthiness result saved');
}

async function fail(checkId: string, message: string) {
  await prisma.creditCheck.update({
    where: { id: checkId },
    data: { status: 'failed', message, completedAt: new Date() },
  });
  logger.warn({ checkId, message }, 'Credit check failed');
}

/** Staff action: run the assessment again on the same linked account. */
export async function rerunCreditCheck(checkId: string, opts: { bureau: boolean }) {
  const check = await prisma.creditCheck.findUnique({ where: { id: checkId } });
  if (!check?.monoAccountId) throw new CreditCheckError('This check has no linked bank account to assess.', 409);
  if (check.status === 'processing') throw new CreditCheckError('This check is already running.', 409);
  await prisma.creditCheck.update({
    where: { id: checkId },
    data: { status: 'bank_linked', bureauCheck: opts.bureau, message: null, canAfford: null, completedAt: null },
  });
  await requestAssessment(checkId);
}

/** Plain summary for staff, in naira (JSON can't carry BigInt). */
export function staffView(c: NonNullable<Awaited<ReturnType<typeof latestCheck>>>) {
  const naira = (k: bigint | null) => (k == null ? null : Number(k) / 100);
  return {
    id: c.id,
    status: c.status,
    bankName: c.bankName,
    accountLast4: c.accountLast4,
    bureauCheck: c.bureauCheck,
    canAfford: c.canAfford,
    monthlyPayment: naira(c.monthlyPaymentKobo),
    totalDebt: naira(c.totalDebtKobo),
    debtByInstitution: Array.isArray(c.debtByInstitution)
      ? (c.debtByInstitution as { institution: string; amount_owed: number }[]).map((d) => ({ institution: d.institution, amountOwed: d.amount_owed / 100 }))
      : [],
    assessedFrom: c.assessedFrom,
    assessedTo: c.assessedTo,
    message: c.message,
    completedAt: c.completedAt,
  };
}
