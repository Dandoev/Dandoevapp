/**
 * BNPL plan maths. Mirrors BNPL_CONFIG in src/lib/constants.ts and
 * calculateInstallment() in src/lib/utils.ts on the web app.
 * Keep the two in sync: the server recalculates on approval, so the figures
 * here are what the customer is shown before applying.
 */
export const BNPL = {
  interestRate: 4, // % per month, flat
  processingFee: 20000,
  healthInsuranceFee: 60000,
  dailySavings: 1000,
  tenureOptions: [6, 12, 18],
  defaultTenure: 12,
  repaymentFrequencyDays: 2,
  lateFeePercent: 2,
  gracePeriodDays: 3,
  minMonthlyIncome: 50000,
};

export type PlanQuote = {
  principal: number;
  tenure: number;
  installmentAmount: number;
  numberOfInstallments: number;
  totalInterest: number;
  healthInsuranceFee: number;
  processingFee: number;
  totalSavings: number;
  totalRepayable: number;
};

export function quotePlan(principal: number, tenureMonths: number, monthlyRate = BNPL.interestRate): PlanQuote {
  const totalInterest = Math.round(principal * (monthlyRate / 100) * tenureMonths);
  const totalDays = tenureMonths * 30;
  const totalSavings = totalDays * BNPL.dailySavings;
  const totalRepayable = principal + totalInterest + BNPL.healthInsuranceFee + BNPL.processingFee + totalSavings;
  const numberOfInstallments = Math.floor(totalDays / BNPL.repaymentFrequencyDays);
  const installmentAmount = Math.ceil(totalRepayable / numberOfInstallments);
  return {
    principal,
    tenure: tenureMonths,
    installmentAmount,
    numberOfInstallments,
    totalInterest,
    healthInsuranceFee: BNPL.healthInsuranceFee,
    processingFee: BNPL.processingFee,
    totalSavings,
    totalRepayable,
  };
}

/** Lowest per-payment amount across tenures, for "from ₦x / 2 days" labels. */
export function fromAmount(price: number): number {
  return Math.min(...BNPL.tenureOptions.map(t => quotePlan(price, t).installmentAmount));
}
