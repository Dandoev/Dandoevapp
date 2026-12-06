// ============================================================
// Changing the plan on an application before it's decided
//
//   staff    → offerPlan     a plan of their choosing (any length, optionally a lower rate);
//                            the customer is notified and accepts it in the app
//   customer → switchPlan    a suggested plan (see plan-recommendation.ts) or the staff offer
//
// After a switch, Mono checks the bank account again against the new plan (bank data only,
// one billed request) and staff decide as usual. Nothing here approves a loan.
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

/** Staff: offer the customer a plan of their choosing. Replaces any earlier offer. */
export async function offerPlan(loanId: string, staffId: string, input: { tenure: number; interestRate?: number; note?: string }) {
  const loan = await openLoan(loanId);
  const interestRate = input.interestRate ?? Number(loan.interestRate);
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
      // Mono's verdict was for the old plan; it's worked out again below.
      affordability: null,
    },
  });
  await prisma.auditLog.create({
    data: {
      userId,
      action: 'loan_plan_changed',
      resource: 'loan',
      resourceId: loanId,
      details: `Customer moved from a ${loan.tenure}-month to a ${tenure}-month plan${'acceptOffer' in choice ? ' (staff offer)' : ''}: ${naira(q.installmentAmount)} per payment.`,
    },
  });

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

  return { tenure, installmentAmount: q.installmentAmount, numberOfInstallments: q.numberOfInstallments, totalRepayable: q.totalRepayable };
}
