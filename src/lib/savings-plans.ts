// ============================================================
// Optional Savings Plans — Daily, Weekly, Monthly, and Custom (hours / days)
//
// Savings are optional on BNPL plans. Each plan has an admin-configurable
// monthly interest rate (%) and default contribution amount. Custom plans
// require a fixed interval (every N hours or every N days) so the system can
// always calculate monthly savings, total saved, and interest earned.
// ============================================================
import { z } from 'zod';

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

export const isAllowedCustomInterval = (every?: number, unit?: CustomIntervalUnit) =>
  CUSTOM_SAVINGS_INTERVALS.some((o) => o.every === every && o.unit === unit);

export interface SavingsPlanConfig {
  interestRatePercent: number; // % per month
  defaultAmount: number;       // ₦ per contribution
}

export interface SavingsPlanSettings {
  daily: SavingsPlanConfig;
  weekly: SavingsPlanConfig;
  monthly: SavingsPlanConfig;
  custom: SavingsPlanConfig;
}

export const DEFAULT_SAVINGS_PLANS: SavingsPlanSettings = {
  daily: { interestRatePercent: 1.5, defaultAmount: 1000 },
  weekly: { interestRatePercent: 1.2, defaultAmount: 5000 },
  monthly: { interestRatePercent: 1.0, defaultAmount: 20000 },
  custom: { interestRatePercent: 1.5, defaultAmount: 500 },
};

export interface SavingsSelection {
  type: SavingsPlanType;
  /** Amount per contribution (₦). Ignored when type === 'none'. */
  amount?: number;
  /** Custom plan only: repeat every N hours or days (>= 1). */
  customEvery?: number;
  customUnit?: CustomIntervalUnit;
}

export interface SavingsQuote {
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
}

export const savingsPlanConfigSchema = z.object({
  interestRatePercent: z.number().min(0).max(50),
  defaultAmount: z.number().min(0).max(10_000_000),
});

export const savingsPlanSettingsSchema = z.object({
  daily: savingsPlanConfigSchema,
  weekly: savingsPlanConfigSchema,
  monthly: savingsPlanConfigSchema,
  custom: savingsPlanConfigSchema,
});

export const savingsSelectionSchema = z
  .object({
    type: z.enum(['none', 'daily', 'weekly', 'monthly', 'custom']),
    amount: z.number().min(0).max(10_000_000).optional(),
    customEvery: z.number().int().min(1).max(720).optional(),
    customUnit: z.enum(['hour', 'day']).optional(),
  })
  .superRefine((s, ctx) => {
    if (s.type === 'none') return;
    if (!s.amount || s.amount < 50) {
      ctx.addIssue({ code: 'custom', path: ['amount'], message: 'Enter a savings amount of at least ₦50.' });
    }
    if (s.type === 'custom') {
      if (!isAllowedCustomInterval(s.customEvery, s.customUnit)) {
        ctx.addIssue({
          code: 'custom',
          path: ['customEvery'],
          message: 'Select one of the available custom savings intervals.',
        });
      }
    }
  });

/**
 * Calculate monthly savings, equivalent daily rate (for loan schedule inclusion),
 * total principal saved over `tenureMonths`, and interest earned.
 */
export function quoteSavingsPlan(
  selection: SavingsSelection | null | undefined,
  tenureMonths: number,
  settings: SavingsPlanSettings = DEFAULT_SAVINGS_PLANS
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
  // Recurring monthly deposits earn monthly interest on the growing balance over `months`.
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
