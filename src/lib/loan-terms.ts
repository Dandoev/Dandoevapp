// ============================================================
// Loan terms and plan maths — shared by the server, the website and (mirrored in)
// the mobile app. Admins set the terms in Admin → Loan Settings; every new loan keeps
// a copy of the terms it was applied for on.
//
// Plan maths (unchanged rules, now with a configurable frequency):
//   interest       = principal × monthly rate × months           (flat)
//   savings        = savings per day × days (months × 30)         (compulsory, locked)
//   insurance      = principal × insurance %  (comprehensive: health & personal accident; 10% by default)
//   total          = principal + interest + insurance + processing fee + savings + delivery
//   payments       = days ÷ days between payments  (monthly: one per month;
//                    daily with a rest day: 6 payments a week, days × 6 ÷ 7)
//   each payment   = total ÷ payments, rounded up
// Savings are part of each payment and are moved to the customer's locked savings
// when it is paid (savings per day × days between payments).
// ============================================================

import { DEFAULT_SAVINGS_PLANS, type SavingsPlanSettings } from './savings-plans';

export const REPAYMENT_FREQUENCIES = [
  { days: 1, id: 'daily', label: 'Daily', every: 'day', noun: 'daily' },
  { days: 2, id: 'every_2_days', label: 'Every 2 days', every: '2 days', noun: 'bi-daily' },
  { days: 7, id: 'weekly', label: 'Weekly', every: 'week', noun: 'weekly' },
  { days: 14, id: 'fortnightly', label: 'Every 2 weeks', every: '2 weeks', noun: 'fortnightly' },
  { days: 30, id: 'monthly', label: 'Monthly', every: 'month', noun: 'monthly' },
] as const;

export type RepaymentIntervalDays = (typeof REPAYMENT_FREQUENCIES)[number]['days'];

/** The frequencies a customer can be offered to choose from. */
export const CUSTOMER_FREQUENCIES = [1, 7, 30] as const;

/** What customers may choose now (never empty: falls back to the one the admin shows first). */
export function allowedFrequencies(terms: Pick<LoanTerms, 'paymentFrequencies' | 'repaymentIntervalDays'>): number[] {
  const on = (terms.paymentFrequencies ?? [...CUSTOMER_FREQUENCIES]).filter((d) => (CUSTOMER_FREQUENCIES as readonly number[]).includes(d));
  const list = on.length ? on : [terms.repaymentIntervalDays];
  return [...new Set(list)].sort((a, b) => a - b);
}

/** The frequency selected until the customer picks one. */
export function defaultFrequency(terms: Pick<LoanTerms, 'paymentFrequencies' | 'repaymentIntervalDays'>): number {
  const allowed = allowedFrequencies(terms);
  return allowed.includes(terms.repaymentIntervalDays) ? terms.repaymentIntervalDays : allowed.includes(7) ? 7 : allowed[0];
}

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/** Daily plans: the weekday with no payment (0 Sunday … 6 Saturday), or null when every day is a payment day. */
export function dailyRestDayOf(intervalDays: number, restDay: number | null | undefined): number | null {
  return intervalDays === 1 && restDay != null && restDay >= 0 && restDay <= 6 ? restDay : null;
}

/** Payments in a plan. Daily with a rest day: 6 a week (a month counted as 30 days). */
export function paymentCount(tenureMonths: number, intervalDays: number, restDay: number | null | undefined = null): number {
  if (intervalDays === 30) return Math.max(1, tenureMonths);
  const totalDays = tenureMonths * 30;
  if (dailyRestDayOf(intervalDays, restDay) !== null) return Math.max(1, Math.round((totalDays * 6) / 7));
  return Math.max(1, Math.floor(totalDays / intervalDays));
}

/** "Monday to Saturday, no payment on Sundays" for daily plans with a rest day; otherwise null. */
export function restDayNote(intervalDays: number, restDay: number | null | undefined): string | null {
  const r = dailyRestDayOf(intervalDays, restDay);
  return r === null ? null : `${WEEKDAYS[(r + 1) % 7]} to ${WEEKDAYS[(r + 6) % 7]}, no payment on ${WEEKDAYS[r]}s`;
}

/** Calendar days one payment covers (savings moved per payment = savings per day × this). */
export function daysPerPayment(intervalDays: number, restDay: number | null | undefined = null): number {
  if (intervalDays === 30) return 30;
  return dailyRestDayOf(intervalDays, restDay) !== null ? 7 / 6 : intervalDays;
}

export interface LoanTerms {
  repaymentIntervalDays: number;
  /** Weekly / fortnightly: 0 Sunday … 6 Saturday. null = same weekday as approval. */
  repaymentDayOfWeek: number | null;
  /** Daily plans: no payment on this weekday (0 Sunday … 6 Saturday); null = pay every day. */
  dailyRestDay?: number | null;
  interestRatePercent: number; // flat, per month
  processingFee: number;
  /** Legacy fixed insurance fee (₦). Only used when insurancePercent is not set (older saved loans). */
  healthInsuranceFee: number;
  /** Comprehensive insurance (health & personal accident) as a % of the bike price. */
  insurancePercent?: number;
  /** What the insurance covers, one line each, shown to customers under the insurance line (Admin → Loan Settings). */
  insuranceCover?: string[];
  /** Outright purchases: charge insurance (default on) and the processing fee (default off). Admin → Loan Settings. */
  outrightInsurance?: boolean;
  outrightProcessingFee?: boolean;
  /** A plan bike is handed over only after the rider approves a direct debit (default on). Admin → Loan Settings. */
  requireDirectDebit?: boolean;
  /** Savings plans paid from the bank: add the direct-debit service charge to each debit (default off). Admin → Loan Settings. */
  savingsDebitCharge?: boolean;
  /** Savings inside each payment. Always 0 for new plans (savings are their own, optional plans); older loans keep theirs. */
  savingsPerDay: number;
  tenureOptions: number[]; // months
  defaultTenure: number;
  lateFeePercent: number;
  /** Extra % added for each further day a payment stays unpaid after the late fee (Admin → Loan Settings). */
  lateFeeDailyPercent?: number;
  /** Plans: upcoming payments kept in the wallet; anything above (and above what's overdue) can be withdrawn. Admin → Loan Settings. */
  walletReserveInstalments?: number;
  gracePeriodDays: number;
  minLoanAmount: number;
  maxLoanAmount: number;
  minMonthlyIncome: number;
  deliveryFeeLagos: number;
  deliveryFeeOtherStates: number;
  /** Buying outright (paid in full): home delivery by state. */
  outrightDeliveryFeeLagos: number;
  outrightDeliveryFeeOtherStates: number;
  /** Plan suggestions: the most of a customer's monthly bank inflow a plan may take. */
  maxRepaymentToIncomePercent: number;
  /** Automatic collection tries before a payment waits for the overdue step. */
  collectionRetries: number;
  /** Overdue payments that put a plan in default (guarantors told, recovery opened). */
  missedPaymentsBeforeDefault: number;
  /** Bank accounts Mono checks per application. */
  maxBankAccounts: number;
  /** Times a customer may switch plan on one application (each switch is a billed Mono re-check). */
  maxPlanChanges: number;
  /** What each verification level allows: the most borrowed at once (₦) and bikes on plans at once. */
  level1MaxLoan: number;
  level1MaxBikes: number;
  level2MaxLoan: number;
  level2MaxBikes: number;
  level3MaxLoan: number;
  level3MaxBikes: number;
  /** Optional savings plans & their monthly interest rates (admin-configurable). */
  savingsPlans?: SavingsPlanSettings;
  /**
   * How often customers may choose to pay (days between payments): daily 1, weekly 7, monthly 30.
   * Admin → Loan Settings. repaymentIntervalDays is the one shown first.
   */
  paymentFrequencies?: number[];
}

/** Used until an admin saves Loan Settings. */
export const DEFAULT_LOAN_TERMS: LoanTerms = {
  repaymentIntervalDays: 7,
  repaymentDayOfWeek: null,
  dailyRestDay: 0,
  paymentFrequencies: [1, 7, 30],
  interestRatePercent: 4,
  processingFee: 20000,
  healthInsuranceFee: 60000,
  insurancePercent: 10,
  insuranceCover: ['Health cover', 'Personal accident cover'],
  outrightInsurance: true,
  outrightProcessingFee: false,
  savingsPerDay: 0,
  tenureOptions: [6, 12, 18],
  defaultTenure: 12,
  lateFeePercent: 2,
  lateFeeDailyPercent: 1,
  walletReserveInstalments: 2,
  gracePeriodDays: 1,
  minLoanAmount: 100000,
  maxLoanAmount: 5000000,
  minMonthlyIncome: 50000,
  deliveryFeeLagos: 10000,
  deliveryFeeOtherStates: 20000,
  outrightDeliveryFeeLagos: 30000,
  outrightDeliveryFeeOtherStates: 70000,
  maxRepaymentToIncomePercent: 30,
  collectionRetries: 3,
  missedPaymentsBeforeDefault: 3,
  maxBankAccounts: 3,
  maxPlanChanges: 3,
  level1MaxLoan: 1500000,
  level1MaxBikes: 1,
  level2MaxLoan: 3000000,
  level2MaxBikes: 2,
  level3MaxLoan: 5000000,
  level3MaxBikes: 5,
  savingsPlans: DEFAULT_SAVINGS_PLANS,
};

/** Home delivery fee by state (pick-up is free). Added to the plan total. */
export function deliveryFeeFor(type: 'pickup' | 'home' | undefined | null, state: string | undefined | null, terms: Pick<LoanTerms, 'deliveryFeeLagos' | 'deliveryFeeOtherStates'>): number {
  if (type !== 'home' || !state) return 0;
  return state.trim().toLowerCase() === 'lagos' ? terms.deliveryFeeLagos : terms.deliveryFeeOtherStates;
}

/** What home delivery costs, for the shop pages: "Delivery ₦30,000 in Lagos, ₦70,000 elsewhere. Free pick-up". */
export function deliveryNote(
  buying: 'outright' | 'plan',
  terms: Pick<LoanTerms, 'deliveryFeeLagos' | 'deliveryFeeOtherStates' | 'outrightDeliveryFeeLagos' | 'outrightDeliveryFeeOtherStates'>,
): string {
  const [lagos, other] = buying === 'outright'
    ? [terms.outrightDeliveryFeeLagos, terms.outrightDeliveryFeeOtherStates]
    : [terms.deliveryFeeLagos, terms.deliveryFeeOtherStates];
  const fee = (n: number) => (n > 0 ? `₦${n.toLocaleString('en-NG')}` : 'free');
  if (lagos === other) return lagos > 0 ? `Delivery ${fee(lagos)}. Free pick-up` : 'Free delivery';
  return `Delivery ${fee(lagos)} in Lagos, ${fee(other)} elsewhere. Free pick-up`;
}

export function frequencyOf(intervalDays: number) {
  return REPAYMENT_FREQUENCIES.find((f) => f.days === intervalDays) ?? REPAYMENT_FREQUENCIES[2];
}

/** "/ week", "/ 2 days" … for price labels. */
export const perPaymentLabel = (intervalDays: number) => `/ ${frequencyOf(intervalDays).every}`;

export interface PlanQuote {
  principal: number;
  tenure: number;
  repaymentIntervalDays: number;
  installmentAmount: number;
  numberOfInstallments: number;
  totalInterest: number;
  healthInsuranceFee: number;
  processingFee: number;
  totalSavings: number;
  deliveryFee: number;
  savingsPerPayment: number;
  totalRepayable: number;
}

type QuoteTerms = Pick<LoanTerms, 'repaymentIntervalDays' | 'interestRatePercent' | 'processingFee' | 'healthInsuranceFee' | 'savingsPerDay'> & { insurancePercent?: number; dailyRestDay?: number | null };

/** Comprehensive insurance for a plan: a % of the bike price, or the fixed fee saved on an older loan. */
export const insuranceFor = (principal: number, terms: Pick<QuoteTerms, 'healthInsuranceFee' | 'insurancePercent'>): number =>
  terms.insurancePercent != null ? Math.round(principal * (terms.insurancePercent / 100)) : terms.healthInsuranceFee;

export function quotePlan(principal: number, tenureMonths: number, terms: QuoteTerms = DEFAULT_LOAN_TERMS, deliveryFee = 0): PlanQuote {
  const interval = terms.repaymentIntervalDays > 0 ? terms.repaymentIntervalDays : 7;
  const totalDays = tenureMonths * 30;
  const totalInterest = Math.round(principal * (terms.interestRatePercent / 100) * tenureMonths);
  const totalSavings = Math.round(totalDays * terms.savingsPerDay);
  const insurance = insuranceFor(principal, terms);
  const totalRepayable = principal + totalInterest + insurance + terms.processingFee + totalSavings + deliveryFee;
  const numberOfInstallments = paymentCount(tenureMonths, interval, terms.dailyRestDay);
  return {
    principal,
    tenure: tenureMonths,
    repaymentIntervalDays: interval,
    installmentAmount: Math.ceil(totalRepayable / numberOfInstallments),
    numberOfInstallments,
    totalInterest,
    healthInsuranceFee: insurance,
    processingFee: terms.processingFee,
    totalSavings,
    deliveryFee,
    savingsPerPayment: Math.round(terms.savingsPerDay * daysPerPayment(interval, terms.dailyRestDay)),
    totalRepayable,
  };
}

/** Lowest per-payment amount across the tenure options, for "from ₦x / week" labels. */
export function fromAmount(price: number, terms: LoanTerms = DEFAULT_LOAN_TERMS): number {
  return Math.min(...terms.tenureOptions.map((t) => quotePlan(price, t, terms).installmentAmount));
}

/**
 * Due dates for a plan. Weekly / fortnightly plans with a set weekday start on the first
 * such weekday at least one full interval after the start; others run every N days
 * (monthly: same date each month).
 *
 * firstOnStart: the first payment falls on the start date itself and the rest follow every
 * interval from there (the set weekday is ignored). Used when the customer receives their
 * bike: the first weekly payment is due that day.
 *
 * Daily plans: dayOfWeek is the rest day (no payment that weekday; the payment moves to the next day).
 */
export function repaymentDueDates(start: Date, count: number, intervalDays: number, dayOfWeek: number | null, firstOnStart = false): Date[] {
  const dates: Date[] = [];
  const restDay = dailyRestDayOf(intervalDays, dayOfWeek);
  if (restDay !== null) {
    const d = new Date(start);
    if (!firstOnStart) d.setDate(d.getDate() + 1);
    while (dates.length < count) {
      if (d.getDay() !== restDay) dates.push(new Date(d));
      d.setDate(d.getDate() + 1);
    }
    return dates;
  }
  if (firstOnStart) {
    for (let i = 0; i < count; i++) {
      const d = new Date(start);
      if (intervalDays === 30) d.setMonth(d.getMonth() + i);
      else d.setDate(d.getDate() + i * intervalDays);
      dates.push(d);
    }
    return dates;
  }
  if (intervalDays === 30) {
    for (let i = 1; i <= count; i++) {
      const d = new Date(start);
      d.setMonth(d.getMonth() + i);
      dates.push(d);
    }
    return dates;
  }
  const first = new Date(start);
  first.setDate(first.getDate() + intervalDays);
  if ((intervalDays === 7 || intervalDays === 14) && dayOfWeek !== null && dayOfWeek >= 0 && dayOfWeek <= 6) {
    first.setDate(first.getDate() + ((dayOfWeek - first.getDay() + 7) % 7));
  }
  for (let i = 0; i < count; i++) {
    const d = new Date(first);
    d.setDate(d.getDate() + i * intervalDays);
    dates.push(d);
  }
  return dates;
}

/** Home delivery fee for a bike bought outright (pick-up is free). */
/**
 * Outright purchases pay, in the one payment and only where the admin has switched them on:
 * insurance at the admin's rate on each bike's price, and one processing fee per checkout
 * (pass withProcessingFee only for the first item of a cart).
 */
export function outrightFeesFor(
  unitPrice: number,
  quantity: number,
  terms: Pick<QuoteTerms, 'healthInsuranceFee' | 'insurancePercent'> & { processingFee: number | string; outrightInsurance?: boolean; outrightProcessingFee?: boolean },
  withProcessingFee = true
): { insurance: number; processingFee: number } {
  const qty = Math.max(1, Math.round(quantity));
  return {
    insurance: terms.outrightInsurance === false ? 0 : insuranceFor(unitPrice, terms) * qty,
    processingFee: withProcessingFee && terms.outrightProcessingFee === true ? Math.round(Number(terms.processingFee) || 0) : 0,
  };
}

export function outrightDeliveryFeeFor(type: 'pickup' | 'home' | undefined | null, state: string | undefined | null, terms: Pick<LoanTerms, 'outrightDeliveryFeeLagos' | 'outrightDeliveryFeeOtherStates'>): number {
  return deliveryFeeFor(type, state, { deliveryFeeLagos: terms.outrightDeliveryFeeLagos, deliveryFeeOtherStates: terms.outrightDeliveryFeeOtherStates });
}
