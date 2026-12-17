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
import { decryptField, encryptField } from './field-encryption';
import { getSetting } from './integration-settings';
import { enqueueNotification } from './queue';
import { getCustomerMessage } from './customer-messages';
import { getLoanTerms } from './loan-settings';
import {
  getMonoSecretKey,
  initiateAccountLink,
  requestCreditworthiness,
  getMonthlyInflowKobo,
  getMonoAccountSummary,
  type CreditworthinessResult,
} from './mono';

export type CreditCheckStatus = 'link_started' | 'bank_linked' | 'processing' | 'completed' | 'failed';

/** Loans still being decided can be checked. */
const CHECKABLE_LOAN_STATUSES = ['pending', 'under_review'];

/**
 * Bank accounts with a completed result per application (Admin → Loan Settings).
 * Failed or unfinished links don't count.
 */
export async function maxBankAccounts() {
  return (await getLoanTerms()).maxBankAccounts;
}

/** Where the application stands across all the accounts the customer connected. */
export type Affordability = 'needs_more_evidence' | 'passed' | 'exhausted';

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
    select: { id: true, userId: true, status: true, affordability: true },
  });
  if (!loan || loan.userId !== userId) throw new CreditCheckError('Application not found.', 404);
  if (!CHECKABLE_LOAN_STATUSES.includes(loan.status)) {
    throw new CreditCheckError('This application has already been decided.', 409);
  }

  // One check at a time.
  const existing = await latestCheck(loanId);
  if (existing && ['bank_linked', 'processing'].includes(existing.status)) {
    return { status: existing.status as CreditCheckStatus };
  }

  // After a completed check, another account is only taken when we've asked for one.
  const completed = await prisma.creditCheck.count({ where: { loanId, status: 'completed' } });
  if (completed > 0) {
    if (completed >= (await maxBankAccounts())) {
      throw new CreditCheckError("You've connected the most bank accounts we can check for this application.", 409, 'bank_limit_reached');
    }
    if (loan.affordability !== 'needs_more_evidence') {
      return { status: 'completed' };
    }
  }

  if (!(await getMonoSecretKey('connect'))) {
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
  // Bureau debt belongs to the person (BVN), not the account: only check it on the first account.
  await prisma.creditCheck.create({ data: { userId, loanId, reference, status: 'link_started', bureauCheck: completed === 0 } });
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

  // The same account again: don't pay Mono to assess it twice.
  const already = await prisma.creditCheck.findFirst({
    where: { loanId: check.loanId, monoAccountId: String(accountId), status: 'completed', id: { not: check.id } },
    select: { id: true },
  });
  if (already) {
    await prisma.creditCheck.updateMany({
      where: { id: check.id, status: 'link_started' },
      data: { status: 'failed', monoAccountId: String(accountId), message: ALREADY_CHECKED, completedAt: new Date() },
    });
    return;
  }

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

  // The customer doesn't type bank details when they connect with Mono: save the
  // account Mono read (number, name, bank) on their profile and on the application.
  const accountName = account.name ? String(account.name).trim() : '';
  const bankName = account.institution?.name ? String(account.institution.name) : '';
  if (/^\d{10}$/.test(accountNumber) && accountName && bankName) {
    const details = { bankName, bankAccountNumber: encryptField(accountNumber), bankAccountName: accountName };
    await prisma.user.update({ where: { id: check.userId }, data: details }).catch((e) =>
      logger.warn({ error: e.message, checkId: check.id }, 'Could not save Mono bank details on the profile'));
  }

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
  // The account may reach us through account_updated before account_connected: check for repeats here too.
  const pending = await prisma.creditCheck.findUnique({ where: { id: checkId }, select: { loanId: true, monoAccountId: true } });
  if (pending?.monoAccountId) {
    const already = await prisma.creditCheck.findFirst({
      where: { loanId: pending.loanId, monoAccountId: pending.monoAccountId, status: 'completed', id: { not: checkId } },
      select: { id: true },
    });
    if (already) return fail(checkId, ALREADY_CHECKED);
  }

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

  // Mono only assesses personal accounts: turn a business account away before a (billed) request.
  const account = await getMonoAccountSummary(check.monoAccountId!).catch(() => null);
  if (account?.type && /business|corporate/i.test(account.type)) return fail(checkId, BUSINESS_ACCOUNT);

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
    // Keep Mono's own reason so staff can see why (e.g. product not enabled, account still syncing).
    await fail(checkId, `Mono did not accept the assessment request: ${monoReason(error.message)}`);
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

  // Can't afford this plan: find out how much comes into the account each month, so the app
  // can suggest a plan that fits (see plan-recommendation.ts).
  if (data.summary?.can_afford !== true && check.monoAccountId) {
    try {
      const inflow = await getMonthlyInflowKobo(check.monoAccountId, start, end);
      if (inflow != null) await prisma.creditCheck.update({ where: { id: check.id }, data: { monthlyInflowKobo: BigInt(inflow) } });
    } catch (error: any) {
      logger.warn({ checkId: check.id, error: error.message }, 'Could not read monthly inflow from Mono');
    }
  }
  await evaluateAffordability(check.loanId);
}

const ALREADY_CHECKED = 'This account was already checked. Connect a different one.';

/**
 * Looks at every account the customer connected for this application:
 *   one can afford the plan     → passed (back to normal staff review)
 *   none yet, room for another  → needs_more_evidence (we ask for another account)
 *   none, and the limit reached → exhausted (staff decide; we stop asking)
 * Never touches an application that has already been decided.
 */
export async function evaluateAffordability(loanId: string): Promise<Affordability | null> {
  const loan = await prisma.loan.findUnique({
    where: { id: loanId },
    select: { id: true, userId: true, status: true, affordability: true, bike: { select: { name: true } } },
  });
  if (!loan || !CHECKABLE_LOAN_STATUSES.includes(loan.status)) return null;

  const checks = await prisma.creditCheck.findMany({ where: { loanId, status: 'completed' }, select: { canAfford: true } });
  if (checks.length === 0) return null;

  const next: Affordability = checks.some((c) => c.canAfford === true)
    ? 'passed'
    : checks.length < (await maxBankAccounts()) ? 'needs_more_evidence' : 'exhausted';

  // Ask once per change of state, not on every webhook.
  const changed = await prisma.loan.updateMany({
    where: { id: loanId, OR: [{ affordability: null }, { affordability: { not: next } }] },
    data: {
      affordability: next,
      ...(next === 'needs_more_evidence' ? { affordabilityRequestedAt: new Date(), affordabilityRequestedBy: 'auto' } : {}),
    },
  });
  if (changed.count > 0 && next === 'needs_more_evidence') await askForAnotherAccount(loan.userId, loanId, loan.bike.name);
  logger.info({ loanId, affordability: next, accounts: checks.length }, 'Affordability evaluated');
  return next;
}

/** Push: their plan couldn't be approved from the account they connected. */
async function askForAnotherAccount(userId: string, loanId: string, bikeName: string) {
  await enqueueNotification({
    userId,
    type: 'affordability_more_evidence',
    title: 'Connect another bank account',
    message: `We couldn't approve your ${bikeName} plan from the account you connected. If you're paid into another account, connect it and we'll check again.`,
    channels: ['push'],
    payload: { loanId },
  }).catch((error) => logger.warn({ error: error.message, loanId }, 'Could not queue affordability notification'));
}

/** Staff action: ask the customer for another bank account (e.g. Mono couldn't read the first). */
export async function requestAnotherAccount(loanId: string, staffId: string) {
  const loan = await prisma.loan.findUnique({
    where: { id: loanId },
    select: { userId: true, status: true, bike: { select: { name: true } } },
  });
  if (!loan) throw new CreditCheckError('Application not found.', 404);
  if (!CHECKABLE_LOAN_STATUSES.includes(loan.status)) throw new CreditCheckError('This application has already been decided.', 409);
  const completed = await prisma.creditCheck.count({ where: { loanId, status: 'completed' } });
  const limit = await maxBankAccounts();
  if (completed >= limit) {
    throw new CreditCheckError(`The customer has already connected ${limit} accounts.`, 409, 'bank_limit_reached');
  }
  await prisma.loan.update({
    where: { id: loanId },
    data: { affordability: 'needs_more_evidence', affordabilityRequestedAt: new Date(), affordabilityRequestedBy: staffId },
  });
  await askForAnotherAccount(loan.userId, loanId, loan.bike.name);
}

/** What the customer sees about their connected accounts: progress, never Mono's verdict. */
export async function customerView(loanId: string) {
  const [loan, checks] = await Promise.all([
    prisma.loan.findUnique({ where: { id: loanId }, select: { affordability: true } }),
    prisma.creditCheck.findMany({ where: { loanId }, orderBy: { createdAt: 'asc' } }),
  ]);
  const shown = checks
    .filter((c) => c.status !== 'link_started' && c.message !== 'Bank linking was not finished.');
  // A corporate account: the customer sees the admin's wording (Customer messages).
  // (older checks stored Mono's own wording: "… This is a business account …")
  const isBusiness = (m: string | null) => !!m && (m === BUSINESS_ACCOUNT || /business account/i.test(m));
  const businessText = checks.some((c) => isBusiness(c.message)) ? (await getCustomerMessage('corporate_account')).text : null;
  const accounts = shown
    .map((c) => ({
      bankName: c.bankName,
      accountLast4: c.accountLast4,
      state: c.status === 'completed' ? 'checked' : c.status === 'failed' ? 'failed' : 'checking',
      message: c.status === 'failed' && c.message === ALREADY_CHECKED ? ALREADY_CHECKED
        : c.status === 'failed' && isBusiness(c.message) ? businessText
        : null,
    }));
  // Why another account is needed, so the app says the right thing:
  //   cannot_afford: an account was read and the plan is more than it can carry;
  //   unreadable:    no account could be read (e.g. a business account Mono won't assess);
  //   requested:     staff asked for another account for another reason.
  const read = checks.filter((c) => c.status === 'completed');
  const affordabilityReason: 'cannot_afford' | 'unreadable' | 'requested' =
    read.some((c) => c.canAfford === false) ? 'cannot_afford'
    : read.length === 0 && checks.some((c) => c.status === 'failed' && c.message !== 'Bank linking was not finished.') ? 'unreadable'
    : 'requested';
  return {
    affordability: (loan?.affordability ?? null) as Affordability | null,
    affordabilityReason,
    business: !!businessText,
    accountsChecked: checks.filter((c) => c.status === 'completed').length,
    accountsAllowed: await maxBankAccounts(),
    accounts,
  };
}

const BUSINESS_ACCOUNT = "This is a business account. Mono's affordability check only works on personal accounts: ask the rider to connect their personal account (the one their earnings are paid into).";

/** Mono's message from "Mono API error [status]: {json}" (or the raw text, shortened). */
function monoReason(raw: string): string {
  const m = /\[(\d+)\]:\s*([\s\S]*)$/.exec(raw ?? '');
  if (!m) return (raw ?? 'unknown error').slice(0, 200);
  let text = m[2];
  try {
    const j = JSON.parse(m[2]);
    text = j.message || j.error?.message || j.data?.message || (typeof j.error === 'string' ? j.error : m[2]);
  } catch { /* not JSON */ }
  // Mono's common answers, in words staff can act on.
  if (/only available for personal accounts/i.test(text)) return BUSINESS_ACCOUNT;
  if (/no transaction found/i.test(text)) {
    return 'Mono has no transactions for this account yet. Wait for Mono to finish reading it and rerun, or ask the rider to connect the account they get paid into.';
  }
  return `${String(text).slice(0, 200)} (HTTP ${m[1]})`;
}

async function fail(checkId: string, message: string) {
  const check = await prisma.creditCheck.update({
    where: { id: checkId },
    data: { status: 'failed', message, completedAt: new Date() },
    select: { userId: true, bankName: true, accountLast4: true },
  });
  logger.warn({ checkId, message }, 'Credit check failed');
  if (message === BUSINESS_ACCOUNT) await tellCustomerBusinessAccount(checkId, check);
}

/** Corporate / business account: tell the rider to connect their personal account (admin's wording). Never throws. */
async function tellCustomerBusinessAccount(checkId: string, check: { userId: string; bankName: string | null; accountLast4: string | null }) {
  try {
    const m = await getCustomerMessage('corporate_account');
    const which = check.bankName ? ` (${check.bankName}${check.accountLast4 ? ` ••${check.accountLast4}` : ''})` : '';
    await enqueueNotification({
      userId: check.userId,
      type: 'corporate_account',
      title: m.title,
      message: which ? m.text.replace(/^The account you connected/, `The account you connected${which}`) : m.text,
      channels: ['push', 'sms'],
      payload: { creditCheckId: checkId },
    });
  } catch (error) {
    logger.warn({ checkId, error: error instanceof Error ? error.message : String(error) }, 'Could not send the corporate account notice');
  }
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
    monthlyInflow: naira(c.monthlyInflowKobo),
    /** Plan length (months) Mono assessed; differs from the loan's after a plan change. */
    term: c.term,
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
