import { apiUrl } from './config';

export type SavingsPlanType = 'none' | 'daily' | 'weekly' | 'monthly' | 'custom';
export type CustomIntervalUnit = 'hour' | 'day';

export const CUSTOM_SAVINGS_INTERVALS: readonly {
  id: string;
  label: string;
  every: number;
  unit: CustomIntervalUnit;
}[] = [
  { id: '1h', label: 'Every 1 hour', every: 1, unit: 'hour' },
  { id: '6h', label: 'Every 6 hours', every: 6, unit: 'hour' },
  { id: '12h', label: 'Every 12 hours', every: 12, unit: 'hour' },
  { id: '2d', label: 'Every 2 days', every: 2, unit: 'day' },
  { id: '3d', label: 'Every 3 days', every: 3, unit: 'day' },
];
export type SavingsPlanConfig = { interestRatePercent: number; defaultAmount: number };
export type SavingsPlanSettings = {
  daily: SavingsPlanConfig;
  weekly: SavingsPlanConfig;
  monthly: SavingsPlanConfig;
  custom: SavingsPlanConfig;
};
export type SavingsSelection = {
  type: SavingsPlanType;
  amount?: number;
  customEvery?: number;
  customUnit?: CustomIntervalUnit;
};
export type SavingsQuote = {
  type: SavingsPlanType;
  amountPerContribution: number;
  intervalLabel: string;
  contributionsPerMonth: number;
  monthlyContribution: number;
  equivalentDailyRate: number;
  interestRatePercent: number;
  totalPrincipalSaved: number;
  estimatedInterest: number;
  totalWithInterest: number;
};

export const DEFAULT_SAVINGS_PLANS: SavingsPlanSettings = {
  daily: { interestRatePercent: 1.5, defaultAmount: 1000 },
  weekly: { interestRatePercent: 1.2, defaultAmount: 5000 },
  monthly: { interestRatePercent: 1.0, defaultAmount: 20000 },
  custom: { interestRatePercent: 1.5, defaultAmount: 500 },
};

/**
 * BNPL plan maths. Mirrors quotePlan() in src/lib/loan-terms.ts on the web app.
 * The terms come from Admin → Loan Settings (GET /api/loan-settings, loaded at app
 * start by loadLoanTerms); the values below are only used until that loads.
 */
export const BNPL = {
  interestRate: 4, // % per month, flat
  processingFee: 20000,
  healthInsuranceFee: 60000,
  /** Comprehensive insurance (health & personal accident), % of the bike price. */
  insurancePercent: 10,
  /** Outright purchases: charge insurance / the processing fee (Admin → Loan Settings). */
  outrightInsurance: true,
  outrightProcessingFee: false,
  dailySavings: 1000,
  savingsPlans: DEFAULT_SAVINGS_PLANS,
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

export const everyLabel = (days?: number) => `every ${freq(days).every}`;
export const perLabel = (days?: number) => `/ ${freq(days).every}`;
export const frequencyLabel = (days?: number) => freq(days).label;
export const paymentWeekday = () =>
  (BNPL.repaymentFrequencyDays === 7 || BNPL.repaymentFrequencyDays === 14) && BNPL.repaymentDayOfWeek !== null
    ? WEEKDAYS[BNPL.repaymentDayOfWeek] ?? null
    : null;

let loading: Promise<void> | null = null;

/**
 * The plan length shown first: the longest plan (lowest payment), as on the bike screen.
 * "Choose a plan" starts on the same one, so the price doesn't change between screens.
 */
export const headlineTenure = () => Math.max(...BNPL.tenureOptions);

/** The plan we suggest: the admin's default plan length, if it is offered; otherwise the longest. */
export const recommendedTenure = () =>
  BNPL.tenureOptions.includes(Number(BNPL.defaultTenure)) ? Number(BNPL.defaultTenure) : headlineTenure();

/** Fetch the admin's current loan terms & savings plan rates. */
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
        ...(t.insurancePercent != null ? { insurancePercent: Number(t.insurancePercent) } : {}),
        outrightInsurance: t.outrightInsurance !== false,
        outrightProcessingFee: t.outrightProcessingFee === true,
        dailySavings: Number(t.savingsPerDay),
        ...(t.savingsPlans ? { savingsPlans: t.savingsPlans } : {}),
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
      loading = null;
    });
  return loading;
}

export function quoteSavingsPlan(
  selection: SavingsSelection | null | undefined,
  tenureMonths: number,
  settings: SavingsPlanSettings = BNPL.savingsPlans
): SavingsQuote {
  if (!selection || selection.type === 'none') {
    return {
      type: 'none',
      amountPerContribution: 0,
      intervalLabel: 'No savings',
      contributionsPerMonth: 0,
      monthlyContribution: 0,
      equivalentDailyRate: 0,
      interestRatePercent: 0,
      totalPrincipalSaved: 0,
      estimatedInterest: 0,
      totalWithInterest: 0,
    };
  }
  const plan = settings[selection.type];
  const amount = Math.max(0, Math.round(selection.amount ?? plan.defaultAmount));
  const rate = Math.max(0, Number(plan.interestRatePercent));

  let contributionsPerMonth = 0;
  let intervalLabel = '';
  switch (selection.type) {
    case 'daily':
      contributionsPerMonth = 30;
      intervalLabel = 'Every day';
      break;
    case 'weekly':
      contributionsPerMonth = 30 / 7;
      intervalLabel = 'Every week';
      break;
    case 'monthly':
      contributionsPerMonth = 1;
      intervalLabel = 'Every month';
      break;
    case 'custom': {
      const unit: CustomIntervalUnit = selection.customUnit === 'hour' ? 'hour' : 'day';
      const maxEvery = unit === 'hour' ? 720 : 90;
      const every = Math.min(maxEvery, Math.max(1, Math.round(selection.customEvery || 1)));
      contributionsPerMonth = unit === 'hour' ? 720 / every : 30 / every;
      intervalLabel = every === 1 ? `Every ${unit}` : `Every ${every} ${unit}s`;
      break;
    }
  }
  const monthlyContribution = Math.round(amount * contributionsPerMonth);
  const equivalentDailyRate = Math.round((monthlyContribution / 30) * 100) / 100;
  const months = Math.max(1, Math.round(tenureMonths));
  const totalPrincipalSaved = Math.round(monthlyContribution * months);
  const estimatedInterest = Math.round(monthlyContribution * ((months * (months + 1)) / 2) * (rate / 100));

  return {
    type: selection.type,
    amountPerContribution: amount,
    intervalLabel,
    contributionsPerMonth,
    monthlyContribution,
    equivalentDailyRate,
    interestRatePercent: rate,
    totalPrincipalSaved,
    estimatedInterest,
    totalWithInterest: totalPrincipalSaved + estimatedInterest,
  };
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

export function quotePlan(
  principal: number,
  tenureMonths: number,
  monthlyRate = BNPL.interestRate,
  dailySavings = 0
): PlanQuote {
  const interval = BNPL.repaymentFrequencyDays > 0 ? BNPL.repaymentFrequencyDays : 7;
  const totalDays = tenureMonths * 30;
  const totalInterest = Math.round(principal * (monthlyRate / 100) * tenureMonths);
  const totalSavings = Math.round(totalDays * dailySavings);
  const insurance = Math.round(principal * (BNPL.insurancePercent / 100));
  const totalRepayable = principal + totalInterest + insurance + BNPL.processingFee + totalSavings;
  const numberOfInstallments = Math.max(1, interval === 30 ? tenureMonths : Math.floor(totalDays / interval));
  return {
    principal,
    tenure: tenureMonths,
    repaymentIntervalDays: interval,
    installmentAmount: Math.ceil(totalRepayable / numberOfInstallments),
    numberOfInstallments,
    totalInterest,
    healthInsuranceFee: insurance,
    processingFee: BNPL.processingFee,
    totalSavings,
    savingsPerPayment: Math.round(dailySavings * (interval === 30 ? 30 : interval)),
    totalRepayable,
  };
}

/** Lowest per-payment amount across tenures (without optional savings). */
export function fromAmount(price: number): number {
  return Math.min(...BNPL.tenureOptions.map(t => quotePlan(price, t).installmentAmount));
}

/** Delivery fee when buying outright: by state for home delivery, free for pick-up. */
/** Outright: insurance on each bike and one processing fee per checkout, where the admin has them on (the server charges the same). */
export function outrightFees(unitPrice: number, quantity: number, withProcessingFee = true): { insurance: number; processingFee: number } {
  const qty = Math.max(1, Math.round(quantity));
  return {
    insurance: BNPL.outrightInsurance === false ? 0 : Math.round(unitPrice * (BNPL.insurancePercent / 100)) * qty,
    processingFee: withProcessingFee && BNPL.outrightProcessingFee === true ? Math.round(Number(BNPL.processingFee) || 0) : 0,
  };
}

export function outrightDeliveryFee(type: 'home' | 'pickup', state: string): number {
  if (type !== 'home' || !state) return 0;
  return state.trim().toLowerCase() === 'lagos' ? BNPL.outrightDeliveryFeeLagos : BNPL.outrightDeliveryFeeOtherStates;
}
