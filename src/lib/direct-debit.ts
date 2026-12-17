// Direct debit (Mono mandate) for plan customers: starting one, the signed link we text the
// rider, and the rule that a plan bike isn't handed over until the rider has approved one.
//
// The rider must approve the mandate themselves on Mono's page (banks require the account
// holder's own authorisation, usually a small verification transfer). What is automatic:
// the request is created and the link sent when the plan is approved, sent again when staff
// try to hand over without it, and the bike can't be handed over until Mono confirms it.
import crypto from 'crypto';
import prisma from './prisma';
import logger from './logger';
import { decryptField } from './field-encryption';
import { initiateMandate, monoPaymentReference } from './mono-direct-debit';
import { mandateView } from './mandate-service';
import { enqueueNotification } from './queue';

export const LIVE_LOAN = ['pending', 'under_review', 'approved', 'active'] as const;
const REQUIRE_KEY = 'direct_debit_required';
const SENT_PREFIX = 'direct_debit_link_sent:';
const LINK_DAYS = 14;

export class DirectDebitError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

/** Admin → Loan Settings: a plan bike needs an approved direct debit before handover (default on). */
export async function directDebitRequired(): Promise<boolean> {
  const row = await prisma.systemConfig.findUnique({ where: { key: REQUIRE_KEY } }).catch(() => null);
  return row?.value !== 'false';
}

export async function setDirectDebitRequired(on: boolean): Promise<void> {
  const value = on ? 'true' : 'false';
  await prisma.systemConfig.upsert({ where: { key: REQUIRE_KEY }, create: { key: REQUIRE_KEY, value }, update: { value } });
}

export async function latestMandate(userId: string) {
  return prisma.debitMandate.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' } });
}

/** Mono has confirmed the mandate and it can be debited. */
export async function hasApprovedDirectDebit(userId: string): Promise<boolean> {
  const n = await prisma.debitMandate.count({
    where: { userId, status: 'ready', readyToDebit: true, monoMandateId: { not: null }, endDate: { gte: new Date() } },
  });
  return n > 0;
}

/**
 * Start (or reuse a still-open) direct debit for the customer's current plan.
 * Returns Mono's page where they pick their account and authorise it.
 */
export async function startDirectDebit(userId: string, opts: { fromApp?: boolean } = {}) {
  const existing = await latestMandate(userId);
  if (existing && ['approved', 'ready'].includes(existing.status) && existing.endDate > new Date()) {
    throw new DirectDebitError('Direct debit is already set up on your account.', 409);
  }
  const view = mandateView(existing);
  if (view?.url) return { url: view.url, mandate: view };

  const loan = await prisma.loan.findFirst({
    where: { userId, status: { in: [...LIVE_LOAN] } },
    orderBy: { createdAt: 'desc' },
    include: { repayments: { orderBy: { dueDate: 'desc' }, take: 1, select: { dueDate: true } } },
  });
  if (!loan) throw new DirectDebitError('You need a plan before setting up direct debit.', 412);

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new DirectDebitError('Account not found', 404);

  // Limit: what is left to pay plus room for late fees. Runs until a month after the last payment.
  const paid = await prisma.repayment.aggregate({ where: { loanId: loan.id }, _sum: { amountPaid: true } });
  const remaining = Number(loan.totalRepayable ?? loan.loanAmount) - Number(paid._sum.amountPaid ?? 0);
  const amountLimit = Math.max(Math.ceil(remaining * 1.1), 1000);
  const startDate = new Date();
  const lastDue = loan.repayments[0]?.dueDate ?? new Date(Date.now() + loan.tenure * 31 * 86_400_000);
  const endDate = new Date(lastDue.getTime() + 30 * 86_400_000);

  const row = await prisma.debitMandate.create({
    data: { userId, loanId: loan.id, reference: monoPaymentReference('DDM'), amountLimit, startDate, endDate },
  });

  let bvn: string | null = null;
  try { bvn = user.bvn ? decryptField(user.bvn) : null; } catch { bvn = null; }

  try {
    const appUrl = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
    const { monoUrl, mandateId, mandateType } = await initiateMandate({
      reference: row.reference,
      amountLimitNaira: amountLimit,
      startDate,
      endDate,
      description: 'DandoEV plan repayments',
      redirectUrl: opts.fromApp ? `${appUrl}/app-return?to=direct-debit-done` : `${appUrl}/direct-debit?done=1`,
      customer: { name: `${user.firstName} ${user.lastName}`.trim(), email: user.email, phone: user.phone, address: user.address, bvn },
    });
    const saved = await prisma.debitMandate.update({ where: { id: row.id }, data: { monoUrl, monoMandateId: mandateId } });
    // Which kind Mono accepted: Sweep (also covers the customer's other BVN-linked accounts) or,
    // if Mono refused Sweep, one account only. Staff see it in the audit log.
    await prisma.auditLog.create({
      data: {
        userId, action: 'mandate_started', resource: 'loan', resourceId: loan.id,
        details: mandateType === 'sweep'
          ? 'Direct debit started as Mono Sweep: it covers this customer’s other BVN-linked bank accounts too.'
          : 'Direct debit started on one account only (Mono did not accept Sweep, or Admin → Integrations is set to emandate).',
      },
    }).catch(() => null);
    logger.info({ mandateId: row.id, mandateType, userId }, 'Direct debit started');
    return { url: monoUrl, mandate: mandateView(saved) };
  } catch (err) {
    await prisma.debitMandate.update({ where: { id: row.id }, data: { status: 'failed', message: String((err as Error).message).slice(0, 300) } });
    throw err;
  }
}

// ---- The link we text the rider (no sign-in needed: it only starts their own mandate) ----

function linkSecret(): string {
  const s = process.env.INVOICE_LINK_SECRET || process.env.FIELD_ENCRYPTION_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!s) throw new Error('No secret available to sign direct-debit links');
  return s;
}
const sign = (userId: string, exp: number) => crypto.createHmac('sha256', linkSecret()).update(`direct-debit:${userId}:${exp}`).digest('base64url').slice(0, 22);

export function directDebitLink(userId: string): string {
  const exp = Math.floor(Date.now() / 1000) + LINK_DAYS * 86_400;
  const base = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
  return `${base}/api/direct-debit/start?u=${userId}&t=${exp}.${sign(userId, exp)}`;
}

export function verifyDirectDebitLink(userId: string | null, token: string | null): boolean {
  if (!userId) return false;
  const [expText, sig] = (token ?? '').split('.');
  const exp = Number(expText);
  if (!sig || !Number.isFinite(exp) || exp < Date.now() / 1000) return false;
  const expected = Buffer.from(sign(userId, exp));
  const given = Buffer.from(sig);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

/**
 * Text, push and email the rider the link to approve their direct debit. Skipped if they
 * already have one, or if a link went out in the last `minHours` (unless forced by staff).
 * Returns whether it was sent.
 */
export async function sendDirectDebitRequest(
  userId: string,
  why: 'approved' | 'handover' | 'staff' | 'reminder' | 'cancelled',
  minHours = 6,
): Promise<boolean> {
  if (await hasApprovedOrReadyDirectDebit(userId)) return false;
  const key = SENT_PREFIX + userId;
  const last = await prisma.systemConfig.findUnique({ where: { key } });
  if (why !== 'staff' && last && Date.now() - new Date(last.value).getTime() < minHours * 3600_000) return false;

  const link = directDebitLink(userId);
  const lead = why === 'cancelled'
    ? 'Your automatic payments from your bank have stopped. They are part of your plan agreement: please set them up again so your payments aren’t missed.'
    : why === 'approved'
    ? 'Your plan is approved. Next, set up automatic payments from your bank. It is part of your plan agreement and is needed before we can hand over your bike.'
    : why === 'handover'
      ? 'We can’t hand over your bike until automatic payments from your bank are set up.'
      : 'Please set up automatic payments from your bank for your DandoEV plan, as agreed in your plan terms.';
  await enqueueNotification({
    userId,
    type: 'direct_debit_request',
    title: 'Set up automatic payments',
    message: `${lead} Tap to do it now (takes about 2 minutes; your bank may ask for a small verification transfer): ${link}`,
    channels: ['sms', 'push', 'email'],
    payload: { screen: 'Payments' },
  });
  const now = new Date().toISOString();
  await prisma.systemConfig.upsert({ where: { key }, create: { key, value: now }, update: { value: now } });
  logger.info({ userId, why }, 'Direct-debit link sent');
  return true;
}

/** Record that the link went out (the handover window shows when). */
export async function markDirectDebitLinkSent(userId: string): Promise<void> {
  const key = SENT_PREFIX + userId;
  const now = new Date().toISOString();
  await prisma.systemConfig.upsert({ where: { key }, create: { key, value: now }, update: { value: now } });
}

/** Message staff see when a handover is blocked. */
export const HANDOVER_NEEDS_DIRECT_DEBIT =
  'The rider hasn’t set up automatic bank payments (direct debit) yet, so the bike can’t be handed over. We’ve sent them the link again by SMS, push and email: once they approve it, try again.';

/**
 * The rider has done their part: Mono shows the mandate approved (it becomes debitable a little
 * later, which Mono confirms by webhook) or already ready.
 */
export async function hasApprovedOrReadyDirectDebit(userId: string): Promise<boolean> {
  const n = await prisma.debitMandate.count({ where: { userId, status: { in: ['approved', 'ready'] }, endDate: { gte: new Date() } } });
  return n > 0;
}

/** What the rider sees if they try to confirm pickup or delivery without it. */
export const RIDER_NEEDS_DIRECT_DEBIT =
  'Set up automatic payments from your bank first: it is part of your plan agreement and is needed before you take your bike. We’ve sent you the link by SMS, or open Payments → "Pay automatically from your bank".';

/** Throws if the rule is on and the rider hasn't approved a direct debit (message for staff or the rider). */
export async function assertDirectDebitForHandover(userId: string, audience: 'staff' | 'rider' = 'staff'): Promise<void> {
  if (!(await directDebitRequired())) return;
  if (await hasApprovedOrReadyDirectDebit(userId)) return;
  await sendDirectDebitRequest(userId, 'handover').catch((e) => logger.warn({ error: (e as Error).message, userId }, 'Could not resend the direct-debit link'));
  throw new DirectDebitError(audience === 'rider' ? RIDER_NEEDS_DIRECT_DEBIT : HANDOVER_NEEDS_DIRECT_DEBIT, 412);
}
