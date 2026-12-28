// Direct debit for plan customers: starting one, the signed link we text the rider, and the
// rule that a plan bike isn't handed over until the rider has approved one.
//
// New direct debits are set up with Paystack (Admin → Integrations → Paystack → "Direct debit
// for new set-ups"); ones already set up with Mono keep being collected by Mono. A rider can
// link up to MAX_DEBIT_ACCOUNTS bank accounts: each is its own mandate, and the daily run tries
// them in turn, so a payment still goes through when one account is short.
//
// The rider must approve each mandate themselves on the provider's page (banks require the
// account holder's own authorisation, a small verification transfer). What is automatic: the
// request is created and the link sent when the plan is approved, sent again when staff try to
// hand over without it, and the bike can't be handed over until one is approved.
import crypto from 'crypto';
import prisma from './prisma';
import logger from './logger';
import { decryptField } from './field-encryption';
import { initiateMandate, monoPaymentReference } from './mono-direct-debit';
import { getMonoSecretKey } from './mono';
import { getSetting } from './integration-settings';
import { directDebitBanks, initializeAuthorization, PaystackDebitError } from './paystack-direct-debit';
import { mandateView, refreshMandate } from './mandate-service';
import { enqueueNotification } from './queue';

/** Plans a direct debit can be set up for. Defaulted ones too: they are still collected, and those riders are sent the link. */
export const LIVE_LOAN = ['pending', 'under_review', 'approved', 'active', 'defaulted'] as const;
const REQUIRE_KEY = 'direct_debit_required';
const SENT_PREFIX = 'direct_debit_link_sent:';
/** A Paystack link this new is opened again (a double tap); an older one is replaced. */
const REUSE_PAYSTACK_LINK_MS = 2 * 60_000;
/** Bank accounts a rider can have direct debits on at once. */
export const MAX_DEBIT_ACCOUNTS = 3;
/** Savings only: the most a direct debit may take in all (Mono needs a limit), and how long it runs. */
const SAVINGS_MANDATE_LIMIT = 5_000_000;
const SAVINGS_MANDATE_MS = (3 * 365 + 30) * 86_400_000;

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

/** Who sets up new direct debits: Paystack unless Admin → Integrations says mono (or Paystack has no key). */
export async function directDebitProvider(): Promise<'paystack' | 'mono'> {
  const chosen = (await getSetting('DIRECT_DEBIT_PROVIDER'))?.toLowerCase();
  if (chosen === 'mono') return 'mono';
  return (await getSetting('PAYSTACK_SECRET_KEY')) ? 'paystack' : 'mono';
}

/** Whether direct debit can be offered at all (either provider configured). */
export async function directDebitAvailable(): Promise<boolean> {
  if (await getSetting('PAYSTACK_SECRET_KEY')) return true;
  return Boolean(await getMonoSecretKey('payments'));
}

/** A bank the rider can pick before we open the provider's page. `id` is what the apps send back. */
export interface DebitBankOption { id: string; name: string; note?: string }

/** Banks Paystack can't debit but Mono can (docs.mono.co → Direct Debit → Bank coverage, Dec 2026). */
const MONO_BANKS: (DebitBankOption & { match: RegExp })[] = [
  { id: 'opay', name: 'OPay', match: /\bo-?pay\b/i },
  { id: 'kuda', name: 'Kuda', note: 'Tier 3 accounts only', match: /\bkuda\b/i },
];

async function bankChoices(): Promise<(DebitBankOption & { provider: 'paystack' | 'mono' })[] | null> {
  if ((await directDebitProvider()) !== 'paystack') return null;
  const paystack = await directDebitBanks();
  const monoOn = (await getSetting('DIRECT_DEBIT_OPAY_KUDA'))?.toLowerCase() === 'on' && Boolean(await getMonoSecretKey('payments'));
  // Should Paystack start supporting one of them, it goes to Paystack like any other bank.
  const viaMono = monoOn ? MONO_BANKS.filter((b) => !paystack.some((name) => b.match.test(name))) : [];
  return [
    ...viaMono.map(({ id, name, note }) => ({ id, name, ...(note ? { note } : {}), provider: 'mono' as const })),
    ...paystack.map((name) => ({ id: name, name, provider: 'paystack' as const })),
  ];
}

/**
 * The banks to ask the rider to choose from before starting: the choice decides who sets the
 * direct debit up. Null when there is nothing to ask (all new ones go to Mono, whose page
 * lists its own banks).
 */
export async function debitBankOptions(): Promise<DebitBankOption[] | null> {
  return (await bankChoices())?.map(({ id, name, note }) => ({ id, name, ...(note ? { note } : {}) })) ?? null;
}

type MandateRow = NonNullable<Awaited<ReturnType<typeof prisma.debitMandate.findFirst>>>;

/** Approved or ready, and not past its end date. */
export const isWorkingMandate = (m: Pick<MandateRow, 'status' | 'endDate'>) =>
  ['approved', 'ready'].includes(m.status) && m.endDate >= new Date();

export async function latestMandate(userId: string) {
  return prisma.debitMandate.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' } });
}

/** The rider's direct debits, newest first. */
export async function userMandates(userId: string) {
  return prisma.debitMandate.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 20 });
}

/** The one to show when only one is shown: a ready one, else an approved one, else the newest. */
export function pickMainMandate<T extends Pick<MandateRow, 'status' | 'endDate' | 'readyToDebit'>>(rows: T[]): T | null {
  return rows.find((m) => isWorkingMandate(m) && m.readyToDebit) ?? rows.find(isWorkingMandate) ?? rows[0] ?? null;
}

export async function mainMandate(userId: string) {
  return pickMainMandate(await userMandates(userId));
}

/** At least one direct debit is confirmed and can be debited. */
export async function hasApprovedDirectDebit(userId: string): Promise<boolean> {
  const n = await prisma.debitMandate.count({
    where: {
      userId, status: 'ready', readyToDebit: true, endDate: { gte: new Date() },
      OR: [{ monoMandateId: { not: null } }, { authorizationCode: { not: null } }],
    },
  });
  return n > 0;
}

/**
 * Start a direct debit for the customer's current plan, or reuse one still waiting for them.
 * Returns the provider's page where they pick their account and authorise it.
 * `addAccount`: they already have one and are adding another bank account.
 * `forSavings`: for a savings plan paid from the bank; allowed without a bike plan.
 * `bank`: the id of the bank they chose (debitBankOptions); it decides the provider. Older app
 * versions don't send it and get the default provider.
 */
export async function startDirectDebit(userId: string, opts: { fromApp?: boolean; addAccount?: boolean; forSavings?: boolean; bank?: string | null } = {}) {
  const choices = opts.bank ? await bankChoices() : null;
  const bank = choices?.find((b) => b.id === opts.bank) ?? null;
  if (choices && !bank) {
    throw new DirectDebitError('Automatic payments don’t work with that bank yet. Please choose another bank, or pay from your wallet or with a card.', 400);
  }
  const mandates = await userMandates(userId);
  const working = mandates.filter(isWorkingMandate);
  if (working.length > 0 && !opts.addAccount) {
    throw new DirectDebitError('Direct debit is already set up on your account.', 409);
  }
  if (working.length >= MAX_DEBIT_ACCOUNTS) {
    throw new DirectDebitError(`You can have automatic payments on up to ${MAX_DEBIT_ACCOUNTS} bank accounts.`, 409);
  }
  // Paystack keeps saying "pending" after its page fails to link an account, and the same link can
  // show the same error again. So a rider who comes back gets a new link, unless the earlier
  // attempt turns out to have been approved.
  const replaced: string[] = [];
  for (const m of mandates) {
    const view = mandateView(m);
    if (!view?.url) continue;
    // They now chose a bank the other provider handles: that link can't be used. (A Mono link with
    // no OPay/Kuda name on it was made because Paystack refused, so it does for any bank.)
    const wrongProvider = bank?.provider === 'mono' ? m.provider === 'paystack'
      : bank ? m.provider !== 'paystack' && MONO_BANKS.some((b) => b.match.test(m.bankName ?? '')) : false;
    const reusable = m.provider !== 'paystack' || Date.now() - m.createdAt.getTime() < REUSE_PAYSTACK_LINK_MS;
    if (reusable && !wrongProvider) return { url: view.url, mandate: view };
    const now = await refreshMandate(m).catch(() => m);
    if (isWorkingMandate(now)) throw new DirectDebitError('Your bank account is already linked. There is nothing more to do: we will notify you when it is on.', 409);
    replaced.push(m.id);
  }

  const loan = await prisma.loan.findFirst({
    where: { userId, status: { in: [...LIVE_LOAN] } },
    orderBy: { createdAt: 'desc' },
    include: { repayments: { orderBy: { dueDate: 'desc' }, take: 1, select: { dueDate: true } } },
  });
  if (!loan && !opts.forSavings) throw new DirectDebitError('You need a plan before setting up direct debit.', 412);

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new DirectDebitError('Account not found', 404);

  // Limit: what is left to pay plus room for late fees. Runs until a month after the last payment.
  // For savings, also room (and time) for a long savings plan.
  const startDate = new Date();
  let amountLimit = SAVINGS_MANDATE_LIMIT;
  let endDate = new Date(Date.now() + SAVINGS_MANDATE_MS);
  if (loan) {
    const paid = await prisma.repayment.aggregate({ where: { loanId: loan.id }, _sum: { amountPaid: true } });
    const remaining = Number(loan.totalRepayable ?? loan.loanAmount) - Number(paid._sum.amountPaid ?? 0);
    const lastDue = loan.repayments[0]?.dueDate ?? new Date(Date.now() + loan.tenure * 31 * 86_400_000);
    const planEnd = new Date(lastDue.getTime() + 30 * 86_400_000);
    amountLimit = Math.max(Math.ceil(remaining * 1.1), 1000, opts.forSavings ? SAVINGS_MANDATE_LIMIT : 0);
    endDate = opts.forSavings && planEnd < endDate ? endDate : planEnd;
  }
  const loanId = loan?.id ?? null;
  const resourceId = loan?.id ?? userId;
  const appUrl = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
  const redirectUrl = opts.fromApp ? `${appUrl}/app-return?to=direct-debit-done` : `${appUrl}/direct-debit?done=1`;
  const extra = working.length > 0 ? ' (an extra bank account)' : '';

  // The old links are no longer offered. Their rows stay open, so a late approval is still recorded.
  const retireReplaced = async () => {
    if (replaced.length) await prisma.debitMandate.updateMany({ where: { id: { in: replaced } }, data: { monoUrl: null } }).catch(() => null);
  };

  if ((bank?.provider ?? (await directDebitProvider())) === 'paystack') {
    try {
      const auth = await initializeAuthorization({ email: user.email, callbackUrl: redirectUrl });
      const saved = await prisma.debitMandate.create({
        data: { userId, loanId, provider: 'paystack', reference: auth.reference, monoUrl: auth.redirect_url, amountLimit, startDate, endDate },
      });
      await retireReplaced();
      await prisma.auditLog.create({
        data: { userId, action: 'mandate_started', resource: loan ? 'loan' : 'user', resourceId, details: `Direct debit started with Paystack${extra}${replaced.length ? ' (a new link after an unfinished attempt)' : ''}.` },
      }).catch(() => null);
      logger.info({ mandateId: saved.id, userId, provider: 'paystack' }, 'Direct debit started');
      return { url: auth.redirect_url, mandate: mandateView(saved) };
    } catch (err) {
      // Paystack refused (e.g. Direct Debit not switched on for the business yet): use Mono if
      // it is set up, so riders aren't stuck. Paystack being unreachable is not a refusal.
      const refused = err instanceof PaystackDebitError && (err.status < 500 || err.status === 503);
      if (!refused || !(await getMonoSecretKey('payments'))) {
        await prisma.debitMandate.create({
          data: { userId, loanId, provider: 'paystack', reference: monoPaymentReference('DDF'), amountLimit, startDate, endDate, status: 'failed', message: String((err as Error).message).slice(0, 300) },
        }).catch(() => null);
        throw err;
      }
      logger.warn({ error: (err as Error).message, userId }, 'Paystack refused the direct debit: using Mono');
      await prisma.auditLog.create({
        data: { userId, action: 'mandate_paystack_refused', resource: loan ? 'loan' : 'user', resourceId,
          details: `Paystack refused to start the direct debit (“${String((err as Error).message).slice(0, 200)}”), so it was set up with Mono. Ask Paystack to switch on Direct Debit for the business.` },
      }).catch(() => null);
    }
  }

  const row = await prisma.debitMandate.create({
    // The chosen bank, until Mono tells us the account they really linked.
    data: { userId, loanId, reference: monoPaymentReference('DDM'), amountLimit, startDate, endDate, ...(bank?.provider === 'mono' ? { bankName: bank.name } : {}) },
  });

  let bvn: string | null = null;
  try { bvn = user.bvn ? decryptField(user.bvn) : null; } catch { bvn = null; }

  try {
    const { monoUrl, mandateId, mandateType } = await initiateMandate({
      reference: row.reference,
      amountLimitNaira: amountLimit,
      startDate,
      endDate,
      description: loan ? 'DandoEV plan repayments' : 'DandoEV savings',
      redirectUrl,
      customer: { name: `${user.firstName} ${user.lastName}`.trim(), email: user.email, phone: user.phone, address: user.address, bvn },
    });
    const saved = await prisma.debitMandate.update({ where: { id: row.id }, data: { monoUrl, monoMandateId: mandateId } });
    await retireReplaced();
    // Which kind Mono accepted: Sweep (also covers the customer's other BVN-linked accounts) or,
    // if Mono refused Sweep, one account only. Staff see it in the audit log.
    await prisma.auditLog.create({
      data: {
        userId, action: 'mandate_started', resource: loan ? 'loan' : 'user', resourceId,
        details: mandateType === 'sweep'
          ? `Direct debit started as Mono Sweep${extra}: it covers this customer’s other BVN-linked bank accounts too.`
          : `Direct debit started with Mono on one account only${extra} (Mono did not accept Sweep, or Admin → Integrations is set to emandate).`,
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
const sign = (userId: string, stamp: number) => crypto.createHmac('sha256', linkSecret()).update(`direct-debit:${userId}:${stamp}`).digest('base64url').slice(0, 22);

/** The link does not expire: it only works while the rider has a plan and no direct debit yet. */
export function directDebitLink(userId: string): string {
  const sentAt = Math.floor(Date.now() / 1000);
  const base = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
  return `${base}/api/direct-debit/start?u=${userId}&t=${sentAt}.${sign(userId, sentAt)}`;
}

export function verifyDirectDebitLink(userId: string | null, token: string | null): boolean {
  if (!userId) return false;
  // The number is when the link was sent (an end date in older links). It is only part of the
  // signature, so links that had an end date keep working too.
  const [stampText, sig] = (token ?? '').split('.');
  const stamp = Number(stampText);
  if (!sig || !Number.isFinite(stamp)) return false;
  const expected = Buffer.from(sign(userId, stamp));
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

/** Riders with a plan running and no direct debit are reminded at most this often. */
const REMINDER_EVERY_HOURS = 7 * 24 - 12; // weekly (a little slack so the daily run's time can move)

/**
 * Daily run: riders who already have their bike (plan active or in default) but no direct debit
 * approved or on are sent the set-up link once a week until they set it up. Skipped when direct
 * debit isn't offered, or Admin → Loan Settings doesn't require it. Returns how many were sent.
 */
export async function remindRidersWithoutDirectDebit(): Promise<number> {
  if (!(await directDebitRequired()) || !(await directDebitAvailable())) return 0;
  const loans = await prisma.loan.findMany({
    where: {
      status: { in: ['active', 'defaulted'] },
      user: { debitMandates: { none: { status: { in: ['approved', 'ready'] }, endDate: { gte: new Date() } } } },
    },
    select: { userId: true },
    distinct: ['userId'],
    take: 500,
  });
  let sent = 0;
  for (const { userId } of loans) {
    try {
      if (await sendDirectDebitRequest(userId, 'reminder', REMINDER_EVERY_HOURS)) sent++;
    } catch (error) {
      logger.warn({ error: (error as Error).message, userId }, 'Direct-debit reminder failed');
    }
  }
  if (sent) logger.info({ sent }, 'Weekly direct-debit reminders sent');
  return sent;
}
