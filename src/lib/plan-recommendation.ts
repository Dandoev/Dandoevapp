// ============================================================
// Plan suggestions for an applicant Mono says can't afford their plan
//
//   budget = highest monthly bank inflow across their connected accounts
//            × Loan Settings "most of monthly income a plan may take" (%)
//   same bike  → each plan length that costs no more than the budget per month
//   other bikes → cheaper in-stock bikes that fit the budget on some plan length
//
// Suggestions only: staff still decide every application. Without inflow data (Mono
// couldn't read transactions) the customer is offered the longer plans without a promise
// that they fit.
// ============================================================
import prisma from './prisma';
import logger from './logger';
import { getLoanTerms, termsOfLoan } from './loan-settings';
import { quotePlan, type PlanQuote } from './loan-terms';

/** Payments per month at this interval: 4.29 weekly, 1 monthly. */
const paymentsPerMonth = (intervalDays: number) => (intervalDays === 30 ? 1 : 30 / intervalDays);

/** What a plan costs per month, whatever the payment interval. */
export const monthlyCost = (q: Pick<PlanQuote, 'installmentAmount' | 'repaymentIntervalDays'>) =>
  Math.round(q.installmentAmount * paymentsPerMonth(q.repaymentIntervalDays));

export interface SameBikePlan {
  tenure: number;
  installmentAmount: number;
  numberOfInstallments: number;
  totalRepayable: number;
  monthlyCost: number;
  /** Fits the budget (false when we have no inflow to compare with). */
  fits: boolean;
}

export interface OtherBikePlan {
  bikeId: string;
  name: string;
  image: string | null;
  price: number;
  tenure: number;
  installmentAmount: number;
  numberOfInstallments: number;
}

export interface PlanRecommendations {
  /** Per month, in naira. Null when Mono gave us no inflow. Staff only; the app never shows it. */
  budgetMonthly: number | null;
  currentMonthlyCost: number;
  sameBike: SameBikePlan[];
  otherBikes: OtherBikePlan[];
}

/** Highest monthly inflow (naira) across the applicant's completed checks. */
async function inflowFor(loanId: string): Promise<number | null> {
  const checks = await prisma.creditCheck.findMany({
    where: { loanId, status: 'completed', monthlyInflowKobo: { not: null } },
    select: { monthlyInflowKobo: true },
  });
  if (checks.length === 0) return null;
  return Math.max(...checks.map((c) => Number(c.monthlyInflowKobo) / 100));
}

export async function recommendPlans(loanId: string): Promise<PlanRecommendations | null> {
  const loan = await prisma.loan.findUnique({
    where: { id: loanId },
    include: { bike: { select: { id: true, price: true, category: true } } },
  });
  if (!loan) return null;

  const settings = await getLoanTerms();
  const loanTerms = termsOfLoan(loan);
  const deliveryFee = Number(loan.deliveryFee);
  const principal = Number(loan.loanAmount);
  const inflow = await inflowFor(loanId);
  const budget = inflow != null ? Math.round((inflow * settings.maxRepaymentToIncomePercent) / 100) : null;

  const current = quotePlan(principal, loan.tenure, loanTerms, deliveryFee);
  const currentCost = monthlyCost(current);

  // Same bike, every plan length on offer other than the current one, cheapest per month first.
  const sameBike: SameBikePlan[] = settings.tenureOptions
    .filter((t) => t !== loan.tenure)
    .map((t) => {
      const q = quotePlan(principal, t, loanTerms, deliveryFee);
      const cost = monthlyCost(q);
      return {
        tenure: t,
        installmentAmount: q.installmentAmount,
        numberOfInstallments: q.numberOfInstallments,
        totalRepayable: q.totalRepayable,
        monthlyCost: cost,
        fits: budget != null && cost <= budget,
      };
    })
    // With a budget: only plans that fit. Without one: only plans cheaper per month than now.
    .filter((p) => (budget != null ? p.fits : p.monthlyCost < currentCost))
    .sort((a, b) => a.monthlyCost - b.monthlyCost);

  // Cheaper bikes, only when the same bike can't fit and we know the budget.
  let otherBikes: OtherBikePlan[] = [];
  if (budget != null && sameBike.length === 0) {
    const bikes = await prisma.bike.findMany({
      where: { id: { not: loan.bikeId }, price: { lt: loan.bike.price }, availability: 'in_stock', bnplEligible: true },
      orderBy: { price: 'desc' },
      take: 30,
      select: { id: true, name: true, price: true, images: true },
    });
    for (const b of bikes) {
      const p = Number(b.price);
      if (p < settings.minLoanAmount) continue;
      // Shortest plan that fits keeps the total lowest.
      const fit = [...settings.tenureOptions]
        .sort((x, y) => x - y)
        .map((t) => ({ t, q: quotePlan(p, t, loanTerms, deliveryFee) }))
        .find(({ q }) => monthlyCost(q) <= budget);
      if (!fit) continue;
      otherBikes.push({
        bikeId: b.id,
        name: b.name,
        image: b.images?.[0] ?? null,
        price: p,
        tenure: fit.t,
        installmentAmount: fit.q.installmentAmount,
        numberOfInstallments: fit.q.numberOfInstallments,
      });
      if (otherBikes.length >= 3) break;
    }
  }

  return { budgetMonthly: budget, currentMonthlyCost: currentCost, sameBike, otherBikes };
}

/** Never throws: suggestions must not break the status screen. */
export async function safeRecommendPlans(loanId: string) {
  try {
    return await recommendPlans(loanId);
  } catch (error: any) {
    logger.warn({ loanId, error: error.message }, 'Could not work out plan suggestions');
    return null;
  }
}
