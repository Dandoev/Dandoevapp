import { apiUrl } from './config';

/**
 * BNPL plan maths. Mirrors quotePlan() in src/lib/loan-terms.ts on the web app.
 * The terms come from Admin → Loan Settings (GET /api/loan-settings, loaded at app
 * start by loadLoanTerms); the values below are only used until that loads.
 * The server works out the real figures when the customer applies, so these are
 * what the customer is shown beforehand.
 */
export const BNPL = {
  interestRate: 4, // % per month, flat
  processingFee: 20000,
  healthInsuranceFee: 60000,
  dailySavings: 1000,
  tenureOptions: [6, 12, 18],
  defaultTenure: 12,
  repaymentFrequencyDays: 7,
  repaymentDayOfWeek: null as number | null,
  lateFeePercent: 2,
  gracePeriodDays: 3,
  minMonthlyIncome: 50000,
  deliveryFeeLagos: 10000,
  deliveryFeeOtherStates: 20000,
  /** Buying outright (paid in full): home delivery by state. */
  outrightDeliveryFeeLagos: 30000,
  outrightDeliveryFeeOtherStates: 70000,
};

const FREQUENCIES: Record<number, { every: string; label: string }> = {
  1: { every: 'day', label: 'daily' },
  2: { every: '2 days', label: 'every 2 days' },
  7: { every: 'week', label: 'weekly' },
  14: { every: '2 weeks', label: 'every 2 weeks' },
  30: { every: 'month', label: 'monthly' },
};
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const freq = (days = BNPL.repaymentFrequencyDays) => FREQUENCIES[days] ?? FREQUENCIES[7];

/** "every week", "every 2 days" … */
export const everyLabel = (days?: number) => `every ${freq(days).every}`;
/** "/ week", "/ 2 days" … */
export const perLabel = (days?: number) => `/ ${freq(days).every}`;
/** "weekly", "every 2 days" … */
export const frequencyLabel = (days?: number) => freq(days).label;
/** "Monday", or null when payments fall on the approval weekday. */
export const paymentWeekday = () =>
  (BNPL.repaymentFrequencyDays === 7 || BNPL.repaymentFrequencyDays === 14) && BNPL.repaymentDayOfWeek !== null
    ? WEEKDAYS[BNPL.repaymentDayOfWeek] ?? null
    : null;

let loading: Promise<void> | null = null;

/** Fetch the admin's current loan terms. Safe to call more than once; keeps the defaults on failure. */
export function loadLoanTerms(): Promise<void> {
  loading ??= fetch(apiUrl('/api/loan-settings'))
    .then(r => (r.ok ? r.json() : null))
    .then(d => {
      const t = d?.data;
      if (!t) return;
      Object.assign(BNPL, {
        interestRate: Number(t.interestRatePercent),
        processingFee: Number(t.processingFee),
        healthInsuranceFee: Number(t.healthInsuranceFee),
        dailySavings: Number(t.savingsPerDay),
        tenureOptions: Array.isArray(t.tenureOptions) && t.tenureOptions.length ? t.tenureOptions.map(Number) : BNPL.tenureOptions,
        defaultTenure: Number(t.defaultTenure),
        repaymentFrequencyDays: Number(t.repaymentIntervalDays),
        repaymentDayOfWeek: t.repaymentDayOfWeek ?? null,
        lateFeePercent: Number(t.lateFeePercent),
        gracePeriodDays: Number(t.gracePeriodDays),
        minMonthlyIncome: Number(t.minMonthlyIncome),
        deliveryFeeLagos: Number(t.deliveryFeeLagos),
        deliveryFeeOtherStates: Number(t.deliveryFeeOtherStates),
        ...(t.outrightDeliveryFeeLagos != null ? { outrightDeliveryFeeLagos: Number(t.outrightDeliveryFeeLagos) } : {}),
        ...(t.outrightDeliveryFeeOtherStates != null ? { outrightDeliveryFeeOtherStates: Number(t.outrightDeliveryFeeOtherStates) } : {}),
      });
    })
    .catch(() => {
      loading = null; // try again next time
    });
  return loading;
}

export type PlanQuote = {
  principal: number;
  tenure: number;
  repaymentIntervalDays: number;
  installmentAmount: number;
  numberOfInstallments: number;
  totalInterest: number;
  healthInsuranceFee: number;
  processingFee: number;
  totalSavings: number;
  savingsPerPayment: number;
  totalRepayable: number;
};

export function quotePlan(principal: number, tenureMonths: number, monthlyRate = BNPL.interestRate): PlanQuote {
  const interval = BNPL.repaymentFrequencyDays > 0 ? BNPL.repaymentFrequencyDays : 7;
  const totalDays = tenureMonths * 30;
  const totalInterest = Math.round(principal * (monthlyRate / 100) * tenureMonths);
  const totalSavings = Math.round(totalDays * BNPL.dailySavings);
  const totalRepayable = principal + totalInterest + BNPL.healthInsuranceFee + BNPL.processingFee + totalSavings;
  const numberOfInstallments = Math.max(1, interval === 30 ? tenureMonths : Math.floor(totalDays / interval));
  return {
    principal,
    tenure: tenureMonths,
    repaymentIntervalDays: interval,
    installmentAmount: Math.ceil(totalRepayable / numberOfInstallments),
    numberOfInstallments,
    totalInterest,
    healthInsuranceFee: BNPL.healthInsuranceFee,
    processingFee: BNPL.processingFee,
    totalSavings,
    savingsPerPayment: Math.round(BNPL.dailySavings * interval),
    totalRepayable,
  };
}

/** Lowest per-payment amount across tenures, for "from ₦x / week" labels. */
export function fromAmount(price: number): number {
  return Math.min(...BNPL.tenureOptions.map(t => quotePlan(price, t).installmentAmount));
}

/** Delivery fee when buying outright: by state for home delivery, free for pick-up. */
export function outrightDeliveryFee(type: 'home' | 'pickup', state: string): number {
  if (type !== 'home' || !state) return 0;
  return state.trim().toLowerCase() === 'lagos' ? BNPL.outrightDeliveryFeeLagos : BNPL.outrightDeliveryFeeOtherStates;
}
