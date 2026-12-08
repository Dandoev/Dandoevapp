// ============================================================
// Changing the plan on an application before it's decided
//
//   staff    → offerPlan     a plan of their choosing (any length, optionally a lower rate);
//                            the customer is notified and accepts it in the app
//   customer → switchPlan    a suggested plan (see plan-recommendation.ts) or the staff offer
//
// After a switch to a suggested plan, Mono checks the bank account again against the new plan
// (bank data only, one billed request) and staff decide as usual.
// When the customer accepts a plan staff offered, it's granted at once: staff already judged it
// affordable, so there's no re-check; the application is marked affordable and the staff are told
// straight away that it's ready to approve. (Approval itself still needs the bike's numbers.)
// ============================================================
import { Prisma } from '@prisma/client';
import prisma from './prisma';
import logger from './logger';
import { enqueueNotification } from './queue';
import { getLoanTerms, termsOfLoan } from './loan-settings';
import { quotePlan, frequencyOf } from './loan-terms';
import { rerunCreditCheck } from './credit-check';
import { naira } from './customer-notice';

const OPEN = ['pending', 'under_review'];
/** Plan switches allowed per application (Admin → Loan Settings); keeps billed Mono re-checks bounded. */
export async function maxPlanChanges() {
  return (await getLoanTerms()).maxPlanChanges;
}

export class PlanChangeError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
    this.name = 'PlanChangeError';
  }
}

export interface PlanOffer {
  tenure: number;
  interestRate: number;
  installmentAmount: number;
  numberOfInstallments: number;
  totalRepayable: number;
  repaymentIntervalDays: number;
  note: string | null;
  offeredBy: string;
  offeredAt: string;
}

export function readOffer(value: unknown): PlanOffer | null {
  const o = value as PlanOffer | null;
  return o && typeof o === 'object' && typeof o.tenure === 'number' ? o : null;
}

async function openLoan(loanId: string) {
  const loan = await prisma.loan.findUnique({ where: { id: loanId }, include: { bike: { select: { name: true } } } });
  if (!loan) throw new PlanChangeError('Application not found.', 404);
  if (!OPEN.includes(loan.status)) throw new PlanChangeError('This application has already been decided.', 409);
  return loan;
}

function quoteFor(loan: Awaited<ReturnType<typeof openLoan>>, tenure: number, interestRate: number) {
  return quotePlan(Number(loan.loanAmount), tenure, { ...termsOfLoan(loan), interestRatePercent: interestRate }, Number(loan.deliveryFee));
}

/**
 * What changed between two plans, in words: the length if it changed, and the rate and payment.
 * "18 months, 5% → 4% a month: ₦30,988 → ₦27,364 per payment" rather than "18 to 18 months".
 */
export function describeChange(
  from: { tenure: number; rate: number; payment: number },
  to: { tenure: number; rate: number; payment: number }
): string {
  const parts: string[] = [];
  parts.push(from.tenure === to.tenure ? `kept the ${to.tenure}-month plan` : `from a ${from.tenure}-month to a ${to.tenure}-month plan`);
  if (Math.abs(from.rate - to.rate) > 1e-9) parts.push(`interest ${from.rate}% → ${to.rate}% a month`);
  parts.push(from.payment && Math.round(from.payment) !== Math.round(to.payment)
    ? `${naira(from.payment)} → ${naira(to.payment)} per payment`
    : `${naira(to.payment)} per payment`);
  return parts.join(', ');
}

/** Staff: offer the customer a plan of their choosing. Replaces any earlier offer. */
export async function offerPlan(loanId: string, staffId: string, input: { tenure: number; interestRate?: number; note?: string }) {
  const loan = await openLoan(loanId);
  const interestRate = input.interestRate ?? Number(loan.interestRate);
  if (input.tenure === loan.tenure && Math.abs(interestRate - Number(loan.interestRate)) < 1e-9) {
    throw new PlanChangeError(`They're already on a ${loan.tenure}-month plan at ${interestRate}% a month. Change the months or the rate to offer something different.`, 409);
  }
  const q = quoteFor(loan, input.tenure, interestRate);
  const offer: PlanOffer = {
    tenure: input.tenure,
    interestRate,
    installmentAmount: q.installmentAmount,
    numberOfInstallments: q.numberOfInstallments,
    totalRepayable: q.totalRepayable,
    repaymentIntervalDays: q.repaymentIntervalDays,
    note: input.note?.trim() || null,
    offeredBy: staffId,
    offeredAt: new Date().toISOString(),
  };
  await prisma.loan.update({ where: { id: loanId }, data: { planOffer: offer as unknown as Prisma.InputJsonValue } });
  await prisma.auditLog.create({
    data: {
      userId: staffId,
      action: 'loan_plan_offered',
      resource: 'loan',
      resourceId: loanId,
      details: `Offered a ${offer.tenure}-month plan at ${interestRate}% a month: ${naira(offer.installmentAmount)} per payment, ${naira(offer.totalRepayable)} in total.${offer.note ? ` Note: ${offer.note}` : ''}`,
    },
  });
  await enqueueNotification({
    userId: loan.userId,
    type: 'plan_offered',
    title: 'We have a plan for you',
    message: `We've put together a ${offer.tenure}-month plan for your ${loan.bike.name}: ${naira(offer.installmentAmount)} every ${frequencyOf(offer.repaymentIntervalDays).every}. Open the app to accept it.`,
    channels: ['push'],
    payload: { loanId },
  }).catch((error) => logger.warn({ error: error.message, loanId }, 'Could not queue plan offer notice'));
  return offer;
}

/** Staff: take an offer back before the customer accepts it. */
export async function withdrawOffer(loanId: string, staffId: string) {
  await openLoan(loanId);
  await prisma.loan.update({ where: { id: loanId }, data: { planOffer: Prisma.DbNull } });
  await prisma.auditLog.create({
    data: { userId: staffId, action: 'loan_plan_offer_withdrawn', resource: 'loan', resourceId: loanId, details: 'Plan offer withdrawn.' },
  });
}

/**
 * Customer: move their application to another plan length, or accept the staff offer.
 * The figures are worked out here; nothing the app sends about amounts is used.
 */
export async function switchPlan(loanId: string, userId: string, choice: { tenure: number } | { acceptOffer: true }) {
  const loan = await openLoan(loanId);
  if (loan.userId !== userId) throw new PlanChangeError('Application not found.', 404);
  if (loan.planChanges >= (await maxPlanChanges())) {
    throw new PlanChangeError("You've changed the plan on this application as many times as we allow. Contact us and we'll help.", 409);
  }

  let tenure: number;
  let interestRate = Number(loan.interestRate);
  const offer = readOffer(loan.planOffer);
  if ('acceptOffer' in choice) {
    if (!offer) throw new PlanChangeError('There is no plan offer on this application.', 409);
    tenure = offer.tenure;
    interestRate = offer.interestRate;
  } else {
    const terms = await getLoanTerms();
    if (!terms.tenureOptions.includes(choice.tenure)) throw new PlanChangeError(`Choose a plan of ${terms.tenureOptions.join(', ')} months.`);
    if (choice.tenure === loan.tenure) throw new PlanChangeError("You're already on this plan.", 409);
    tenure = choice.tenure;
  }

  const accepted = 'acceptOffer' in choice;
  const q = quoteFor(loan, tenure, interestRate);
  await prisma.loan.update({
    where: { id: loanId },
    data: {
      tenure,
      interestRate,
      monthlyRepayment: q.installmentAmount,
      totalRepayable: q.totalRepayable,
      numberOfInstallments: q.numberOfInstallments,
      planOffer: Prisma.DbNull,
      planChanges: { increment: 1 },
      planChangedAt: new Date(),
      // A suggested plan: Mono's verdict was for the old plan, so it's worked out again below.
      // A staff offer: staff chose this plan for this customer, so it stands as affordable.
      affordability: accepted ? 'passed' : null,
    },
  });
  await prisma.auditLog.create({
    data: {
      userId,
      // Its own action, so the dashboard can show "offer accepted" on the application.
      action: accepted ? 'loan_plan_offer_accepted' : 'loan_plan_changed',
      resource: 'loan',
      resourceId: loanId,
      details: `Customer ${accepted ? 'accepted the plan staff offered' : 'moved'}: ${describeChange(
        { tenure: loan.tenure, rate: Number(loan.interestRate), payment: Number(loan.monthlyRepayment ?? 0) },
        { tenure, rate: interestRate, payment: q.installmentAmount }
      )}.`,
    },
  });

  if (accepted) {
    await grantOfferedPlan(loan, offer!, q);
    return { tenure, installmentAmount: q.installmentAmount, numberOfInstallments: q.numberOfInstallments, totalRepayable: q.totalRepayable, granted: true };
  }

  // Ask Mono again, on the account with the most money coming in, against the new plan.
  const best = await prisma.creditCheck.findFirst({
    where: { loanId, status: 'completed', monoAccountId: { not: null } },
    orderBy: [{ monthlyInflowKobo: { sort: 'desc', nulls: 'last' } }, { completedAt: 'desc' }],
    select: { id: true },
  });
  if (best) {
    await rerunCreditCheck(best.id, { bureau: false }).catch((error) =>
      logger.warn({ loanId, error: error.message }, 'Could not re-check affordability after a plan change')
    );
  }

  return { tenure, installmentAmount: q.installmentAmount, numberOfInstallments: q.numberOfInstallments, totalRepayable: q.totalRepayable, granted: false };
}

/** Staff who decide applications: told at once when a customer accepts their offer. */
const DECIDERS = ['super_admin', 'finance_admin', 'compliance_officer'] as const;

/**
 * The customer accepted a staff offer: confirm it to them, and tell the staff (in the app,
 * by push and by email) that it's accepted and ready to approve. Notices never fail the accept.
 */
async function grantOfferedPlan(
  loan: Awaited<ReturnType<typeof openLoan>>,
  offer: PlanOffer,
  q: { installmentAmount: number; totalRepayable: number; repaymentIntervalDays: number }
) {
  const every = frequencyOf(q.repaymentIntervalDays).every;
  const ref = loan.id.slice(0, 8);
  const customer = await prisma.user.findUnique({ where: { id: loan.userId }, select: { firstName: true, lastName: true } });
  const name = customer ? `${customer.firstName} ${customer.lastName}`.trim() : 'A customer';

  await enqueueNotification({
    userId: loan.userId,
    type: 'plan_accepted',
    title: 'Your new plan is in place',
    message: `You're now on the ${offer.tenure}-month plan for your ${loan.bike.name}: ${naira(q.installmentAmount)} every ${every}, ${naira(q.totalRepayable)} in total. Payments start the day you receive your bike.`,
    channels: ['push'],
    payload: { loanId: loan.id },
  }).catch((error) => logger.warn({ error: error.message, loanId: loan.id }, 'Could not queue plan accepted notice'));

  const staff = await prisma.user.findMany({
    where: { role: { in: [...DECIDERS] }, customerStatus: { not: 'suspended' } },
    select: { id: true },
  });
  // The one who made the offer first; everyone else who decides applications too.
  const ids = [...new Set([offer.offeredBy, ...staff.map((s) => s.id)])].filter((id) => staff.some((s) => s.id === id));
  await Promise.all(
    ids.map((userId) =>
      enqueueNotification({
        userId,
        type: 'plan_offer_accepted',
        title: `${name} accepted the plan`,
        message: `${name} accepted the ${offer.tenure}-month plan you offered on application ${ref} (${loan.bike.name}): ${naira(q.installmentAmount)} every ${every}, ${naira(q.totalRepayable)} in total. It's now their plan and the application is ready to approve: open Applications and approve it with the bike's numbers.`,
        channels: ['push', 'email'],
        payload: { loanId: loan.id },
      }).catch((error) => logger.warn({ error: error.message, loanId: loan.id, staffId: userId }, 'Could not tell staff about an accepted plan'))
    )
  );
  logger.info({ loanId: loan.id, staffTold: ids.length }, 'Staff plan offer accepted and granted');
}
