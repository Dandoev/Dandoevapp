import { useEffect, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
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
  /** What the insurance covers, one line each (Admin → Loan Settings). */
  insuranceCover: ['Health cover', 'Personal accident cover'] as string[],
  /** Outright purchases: charge insurance / the processing fee (Admin → Loan Settings). */
  outrightInsurance: true,
  outrightProcessingFee: false,
  dailySavings: 1000,
  savingsPlans: DEFAULT_SAVINGS_PLANS,
  tenureOptions: [6, 12, 18],
  defaultTenure: 18,
  repaymentFrequencyDays: 7,
  /** How often riders may choose to pay (1 daily, 7 weekly, 30 monthly): Admin → Loan Settings. */
  paymentFrequencies: [7] as number[],
  repaymentDayOfWeek: null as number | null,
  /** Daily plans: no payment on this weekday (0 Sunday); null = every day. Admin → Loan Settings. */
  dailyRestDay: 0 as number | null,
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
/** What riders can choose now (never empty). */
export const allowedFrequencies = (): number[] => {
  const on = BNPL.paymentFrequencies.filter((d) => d === 1 || d === 7 || d === 30);
  return on.length ? [...new Set(on)].sort((a, b) => a - b) : [BNPL.repaymentFrequencyDays];
};

/** Selected until the rider picks: the admin's choice if offered, else weekly, else the first. */
export const defaultFrequency = (): number => {
  const a = allowedFrequencies();
  return a.includes(BNPL.repaymentFrequencyDays) ? BNPL.repaymentFrequencyDays : a.includes(7) ? 7 : a[0];
};

/** A frequency the rider chose earlier, if it is still offered; otherwise the default. */
export const usableFrequency = (days?: number | null): number => (days && allowedFrequencies().includes(days) ? days : defaultFrequency());

/** "Daily", "Weekly", "Monthly". */
export const frequencyTitle = (days?: number) => { const l = freq(days).label; return l.charAt(0).toUpperCase() + l.slice(1); };

export const paymentWeekday = (days = BNPL.repaymentFrequencyDays) =>
  (days === 7 || days === 14) && BNPL.repaymentDayOfWeek !== null
    ? WEEKDAYS[BNPL.repaymentDayOfWeek] ?? null
    : null;

/** Daily plans: the weekday with no payment, or null. */
const restDayFor = (days: number): number | null =>
  days === 1 && BNPL.dailyRestDay != null && BNPL.dailyRestDay >= 0 && BNPL.dailyRestDay <= 6 ? BNPL.dailyRestDay : null;

/** "Monday to Saturday, no payment on Sundays" for daily plans with a rest day; otherwise null. */
export const restDayNote = (days?: number): string | null => {
  const r = restDayFor(days ?? defaultFrequency());
  if (r === null) return null;
  return `${WEEKDAYS[(r + 1) % 7]} to ${WEEKDAYS[(r + 6) % 7]}, no payment on ${WEEKDAYS[r]}s`;
};

let loading: Promise<void> | null = null;

/**
 * The plan length shown first: the longest plan (lowest payment), as on the bike screen.
 * "Choose a plan" starts on the same one, so the price doesn't change between screens.
 */
export const headlineTenure = () => Math.max(...BNPL.tenureOptions);

/** The plan lengths on offer: "6 to 18 months", or "12 months" when there is only one. */
export const tenureRange = () => {
  const min = Math.min(...BNPL.tenureOptions), max = headlineTenure();
  return min === max ? `${max} months` : `${min} to ${max} months`;
};

/** The plan we suggest: the admin's default plan length, if it is offered; otherwise the longest. */
export const recommendedTenure = () =>
  BNPL.tenureOptions.includes(Number(BNPL.defaultTenure)) ? Number(BNPL.defaultTenure) : headlineTenure();

const TERMS_KEY = 'loan_terms_v1';
let termsVersion = 0;
const listeners = new Set<() => void>();
let loadedAt = 0;
let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelay = 15_000;

/** Put the admin's terms (GET /api/loan-settings) into BNPL and tell the screens showing them. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- server JSON, each field is converted below
function applyTerms(t: any) {
  Object.assign(BNPL, {
    interestRate: Number(t.interestRatePercent),
    processingFee: Number(t.processingFee),
    healthInsuranceFee: Number(t.healthInsuranceFee),
    ...(t.insurancePercent != null ? { insurancePercent: Number(t.insurancePercent) } : {}),
    ...(Array.isArray(t.insuranceCover) ? { insuranceCover: t.insuranceCover.filter((l: unknown) => typeof l === 'string') } : {}),
    outrightInsurance: t.outrightInsurance !== false,
    outrightProcessingFee: t.outrightProcessingFee === true,
    dailySavings: Number(t.savingsPerDay),
    ...(t.savingsPlans ? { savingsPlans: t.savingsPlans } : {}),
    tenureOptions: Array.isArray(t.tenureOptions) && t.tenureOptions.length ? t.tenureOptions.map(Number) : BNPL.tenureOptions,
    defaultTenure: Number(t.defaultTenure),
    repaymentFrequencyDays: Number(t.repaymentIntervalDays),
    ...(Array.isArray(t.paymentFrequencies) && t.paymentFrequencies.length ? { paymentFrequencies: t.paymentFrequencies.map(Number) } : {}),
    repaymentDayOfWeek: t.repaymentDayOfWeek ?? null,
    ...(t.dailyRestDay !== undefined ? { dailyRestDay: t.dailyRestDay ?? null } : {}),
    lateFeePercent: Number(t.lateFeePercent),
    gracePeriodDays: Number(t.gracePeriodDays),
    minMonthlyIncome: Number(t.minMonthlyIncome),
    deliveryFeeLagos: Number(t.deliveryFeeLagos),
    deliveryFeeOtherStates: Number(t.deliveryFeeOtherStates),
    ...(t.outrightDeliveryFeeLagos != null ? { outrightDeliveryFeeLagos: Number(t.outrightDeliveryFeeLagos) } : {}),
    ...(t.outrightDeliveryFeeOtherStates != null ? { outrightDeliveryFeeOtherStates: Number(t.outrightDeliveryFeeOtherStates) } : {}),
  });
  termsVersion += 1;
  listeners.forEach(l => l());
}

/**
 * Fetch the admin's current loan terms & savings plan rates. The last terms received are kept
 * on the phone and used straight away on the next start, so a slow or sleeping server never
 * shows the built-in values. If the fetch fails, it tries again (15s, 30s, … up to 5 minutes).
 */
export function loadLoanTerms(): Promise<void> {
  if (loading) return loading;
  // Fetched in the last minute: nothing to do (screens call this when they open).
  if (loadedAt && Date.now() - loadedAt < 60_000) return Promise.resolve();
  if (termsVersion === 0) {
    AsyncStorage.getItem(TERMS_KEY)
      .then(saved => { if (saved && termsVersion === 0) applyTerms(JSON.parse(saved)); })
      .catch(() => {});
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  loading = fetch(apiUrl('/api/loan-settings'), { signal: controller.signal })
    .then(r => (r.ok ? r.json() : null))
    .then(d => {
      const t = d?.data;
      if (!t) throw new Error('no terms');
      applyTerms(t);
      retryDelay = 15_000;
      loadedAt = Date.now();
      AsyncStorage.setItem(TERMS_KEY, JSON.stringify(t)).catch(() => {});
    })
    .catch(() => {
      // Try again later; screens keep the saved (or built-in) terms meanwhile.
      loading = null;
      if (!retryTimer) {
        retryTimer = setTimeout(() => { retryTimer = null; loadLoanTerms(); }, retryDelay);
        retryDelay = Math.min(retryDelay * 2, 5 * 60_000);
      }
    })
    .finally(() => { clearTimeout(timer); if (loadedAt) loading = null; });
  return loading;
}

/** For screens that show plan terms: re-renders when the admin's terms arrive or change. */
export function useLoanTerms(): number {
  const v = useSyncExternalStore(subscribeTerms, () => termsVersion);
  useEffect(() => { loadLoanTerms(); }, []);
  return v;
}

function subscribeTerms(onChange: () => void) {
  listeners.add(onChange);
  return () => { listeners.delete(onChange); };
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
  dailySavings = 0,
  /** How often the rider pays (days between payments): their choice, else the default. */
  intervalDays?: number
): PlanQuote {
  const chosen = intervalDays ?? defaultFrequency();
  const interval = chosen > 0 ? chosen : 7;
  const totalDays = tenureMonths * 30;
  const totalInterest = Math.round(principal * (monthlyRate / 100) * tenureMonths);
  const totalSavings = Math.round(totalDays * dailySavings);
  const insurance = Math.round(principal * (BNPL.insurancePercent / 100));
  const totalRepayable = principal + totalInterest + insurance + BNPL.processingFee + totalSavings;
  // Daily with a rest day: 6 payments a week (same rule as the server).
  const rest = restDayFor(interval);
  const numberOfInstallments = Math.max(1, interval === 30 ? tenureMonths : rest !== null ? Math.round((totalDays * 6) / 7) : Math.floor(totalDays / interval));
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
    savingsPerPayment: Math.round(dailySavings * (interval === 30 ? 30 : rest !== null ? 7 / 6 : interval)),
    totalRepayable,
  };
}

/**
 * Compulsory savings in each plan payment (Admin → Loan Settings, ₦ per day). The rider pays
 * them with each payment and gets them back when the plan ends (locked savings).
 */
export function compulsorySavingsPerPayment(intervalDays?: number): number {
  const interval = intervalDays ?? defaultFrequency();
  const rest = restDayFor(interval);
  return Math.round(BNPL.dailySavings * (interval === 30 ? 30 : rest !== null ? 7 / 6 : interval));
}

/** Lowest per-payment amount across tenures (without optional savings). */
export function fromAmount(price: number, intervalDays?: number): number {
  return Math.min(...BNPL.tenureOptions.map(t => quotePlan(price, t, undefined, 0, intervalDays).installmentAmount));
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
