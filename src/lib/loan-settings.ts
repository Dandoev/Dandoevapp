// ============================================================
// Loan Settings store (server only). One database row; defaults until an admin saves.
// ============================================================
import { z } from 'zod';
import prisma from './prisma';
import { CUSTOMER_FREQUENCIES, DEFAULT_LOAN_TERMS, REPAYMENT_FREQUENCIES, dailyRestDayOf, insuranceFor, type LoanTerms } from './loan-terms';
import { DEFAULT_SAVINGS_PLANS, savingsPlanSettingsSchema, type SavingsPlanSettings } from './savings-plans';

const SAVINGS_PLANS_CONFIG_KEY = 'savings_plan_settings';
const INSURANCE_CONFIG_KEY = 'insurance_percent';
const INSURANCE_COVER_KEY = 'insurance_cover';
/** { percent, since }: the daily extra late fee, for plans approved on or after "since". */
export const LATE_FEE_DAILY_KEY = 'late_fee_daily';

export async function getLateFeeDaily(): Promise<{ percent: number; since: string | null }> {
  const row = await prisma.systemConfig.findUnique({ where: { key: LATE_FEE_DAILY_KEY } }).catch(() => null);
  try {
    const v = row ? JSON.parse(row.value) : null;
    return { percent: Number(v?.percent) || 0, since: typeof v?.since === 'string' ? v.since : null };
  } catch {
    return { percent: 0, since: null };
  }
}
/** Plans: how many upcoming payments stay in the wallet; the rest can be withdrawn (lib/plan-reserve.ts). */
const WALLET_RESERVE_KEY = 'wallet_plan_reserve_payments';

export async function getWalletReserveInstalments(): Promise<number> {
  const fallback = DEFAULT_LOAN_TERMS.walletReserveInstalments ?? 2;
  const row = await prisma.systemConfig.findUnique({ where: { key: WALLET_RESERVE_KEY } }).catch(() => null);
  const n = Number(row?.value);
  return row?.value != null && Number.isInteger(n) && n >= 0 && n <= 12 ? n : fallback;
}
/** Same key as lib/direct-debit.ts (read here directly to keep this module's imports small). */
const REQUIRE_DIRECT_DEBIT_KEY = 'direct_debit_required';

async function getRequireDirectDebit(): Promise<boolean> {
  const row = await prisma.systemConfig.findUnique({ where: { key: REQUIRE_DIRECT_DEBIT_KEY } }).catch(() => null);
  return row?.value !== 'false';
}
/** Same key as lib/savings-goals.ts: charge the direct-debit service charge on savings debits (default off). */
const SAVINGS_DEBIT_CHARGE_KEY = 'savings_direct_debit_charge';

async function getSavingsDebitCharge(): Promise<boolean> {
  const row = await prisma.systemConfig.findUnique({ where: { key: SAVINGS_DEBIT_CHARGE_KEY } }).catch(() => null);
  return row?.value === 'true';
}
const OUTRIGHT_CHARGES_KEY = 'outright_charges';
const PAYMENT_FREQUENCIES_KEY = 'payment_frequencies';
const DAILY_REST_DAY_KEY = 'daily_rest_day';

/** Daily plans: the weekday with no payment ('none' saved = every day). Sunday until an admin changes it. */
async function getDailyRestDay(): Promise<number | null> {
  const fallback = DEFAULT_LOAN_TERMS.dailyRestDay ?? null;
  try {
    const row = await prisma.systemConfig.findUnique({ where: { key: DAILY_REST_DAY_KEY } });
    if (!row?.value) return fallback;
    if (row.value === 'none') return null;
    const n = Number(row.value);
    return Number.isInteger(n) && n >= 0 && n <= 6 ? n : fallback;
  } catch {
    return fallback;
  }
}

/** Which payment frequencies customers may choose (daily 1, weekly 7, monthly 30). All three until an admin changes it. */
async function getPaymentFrequencies(): Promise<number[]> {
  const fallback = [...(DEFAULT_LOAN_TERMS.paymentFrequencies ?? CUSTOMER_FREQUENCIES)];
  try {
    const row = await prisma.systemConfig.findUnique({ where: { key: PAYMENT_FREQUENCIES_KEY } });
    if (!row?.value) return fallback;
    const v = JSON.parse(row.value);
    const list = Array.isArray(v) ? v.filter((d) => (CUSTOMER_FREQUENCIES as readonly number[]).includes(d)) : [];
    return list.length ? list : fallback;
  } catch {
    return fallback;
  }
}

/** What outright buyers pay on top of the bike: insurance on, processing fee off, until an admin changes it. */
async function getOutrightCharges(): Promise<{ outrightInsurance: boolean; outrightProcessingFee: boolean }> {
  const fallback = { outrightInsurance: DEFAULT_LOAN_TERMS.outrightInsurance !== false, outrightProcessingFee: DEFAULT_LOAN_TERMS.outrightProcessingFee === true };
  try {
    const row = await prisma.systemConfig.findUnique({ where: { key: OUTRIGHT_CHARGES_KEY } });
    if (!row?.value) return fallback;
    const v = JSON.parse(row.value);
    return {
      outrightInsurance: typeof v.outrightInsurance === 'boolean' ? v.outrightInsurance : fallback.outrightInsurance,
      outrightProcessingFee: typeof v.outrightProcessingFee === 'boolean' ? v.outrightProcessingFee : fallback.outrightProcessingFee,
    };
  } catch {
    return fallback;
  }
}

let cache: { at: number; terms: LoanTerms } | null = null;
const CACHE_MS = 30_000;

type Row = Awaited<ReturnType<typeof prisma.loanSettings.findUnique>>;

function fromRow(row: NonNullable<Row>): LoanTerms {
  return {
    repaymentIntervalDays: row.repaymentIntervalDays,
    repaymentDayOfWeek: row.repaymentDayOfWeek,
    interestRatePercent: Number(row.interestRatePercent),
    processingFee: Number(row.processingFee),
    healthInsuranceFee: Number(row.healthInsuranceFee),
    savingsPerDay: 0, // no savings inside bike payments any more, whatever is still stored
    tenureOptions: [...row.tenureOptions].sort((a, b) => a - b),
    defaultTenure: row.defaultTenure,
    lateFeePercent: Number(row.lateFeePercent),
    gracePeriodDays: row.gracePeriodDays,
    minLoanAmount: Number(row.minLoanAmount),
    maxLoanAmount: Number(row.maxLoanAmount),
    minMonthlyIncome: Number(row.minMonthlyIncome),
    deliveryFeeLagos: Number(row.deliveryFeeLagos),
    deliveryFeeOtherStates: Number(row.deliveryFeeOtherStates),
    outrightDeliveryFeeLagos: Number(row.outrightDeliveryFeeLagos),
    outrightDeliveryFeeOtherStates: Number(row.outrightDeliveryFeeOtherStates),
    maxRepaymentToIncomePercent: Number(row.maxRepaymentToIncomePercent),
    collectionRetries: row.collectionRetries,
    missedPaymentsBeforeDefault: row.missedPaymentsBeforeDefault,
    maxBankAccounts: row.maxBankAccounts,
    maxPlanChanges: row.maxPlanChanges,
    level1MaxLoan: Number(row.level1MaxLoan),
    level1MaxBikes: row.level1MaxBikes,
    level2MaxLoan: Number(row.level2MaxLoan),
    level2MaxBikes: row.level2MaxBikes,
    level3MaxLoan: Number(row.level3MaxLoan),
    level3MaxBikes: row.level3MaxBikes,
  };
}

/** What the insurance covers (Admin → Loan Settings), one line each. */
async function getInsuranceCover(): Promise<string[]> {
  try {
    const row = await prisma.systemConfig.findUnique({ where: { key: INSURANCE_COVER_KEY } });
    const lines = row ? (JSON.parse(row.value) as unknown) : null;
    return Array.isArray(lines) && lines.every((l) => typeof l === 'string') ? lines : DEFAULT_LOAN_TERMS.insuranceCover!;
  } catch {
    return DEFAULT_LOAN_TERMS.insuranceCover!;
  }
}

/** Comprehensive insurance % of the bike price (Admin → Loan Settings); 10% until an admin changes it. */
async function getInsurancePercent(): Promise<number> {
  try {
    const row = await prisma.systemConfig.findUnique({ where: { key: INSURANCE_CONFIG_KEY } });
    const n = row?.value != null ? Number(row.value) : NaN;
    return Number.isFinite(n) && n >= 0 && n <= 50 ? n : DEFAULT_LOAN_TERMS.insurancePercent!;
  } catch {
    return DEFAULT_LOAN_TERMS.insurancePercent!;
  }
}

async function getSavingsPlansFromConfig(): Promise<SavingsPlanSettings> {
  try {
    const row = await prisma.systemConfig.findUnique({ where: { key: SAVINGS_PLANS_CONFIG_KEY } });
    if (!row?.value) return DEFAULT_SAVINGS_PLANS;
    const parsed = savingsPlanSettingsSchema.safeParse(JSON.parse(row.value));
    return parsed.success ? parsed.data : DEFAULT_SAVINGS_PLANS;
  } catch {
    return DEFAULT_SAVINGS_PLANS;
  }
}

/** Current terms for new applications. Falls back to the defaults if the table isn't there yet. */
export async function getLoanTerms(): Promise<LoanTerms & { updatedAt: string | null }> {
  if (cache && Date.now() - cache.at < CACHE_MS) return { ...cache.terms, updatedAt: null };
  try {
    const [row, savingsPlans, insurancePercent, outright, paymentFrequencies, dailyRestDay, insuranceCover, lateFeeDaily, requireDirectDebit, savingsDebitCharge, walletReserveInstalments] = await Promise.all([
      prisma.loanSettings.findUnique({ where: { id: 'default' } }),
      getSavingsPlansFromConfig(),
      getInsurancePercent(),
      getOutrightCharges(),
      getPaymentFrequencies(),
      getDailyRestDay(),
      getInsuranceCover(),
      getLateFeeDaily(),
      getRequireDirectDebit(),
      getSavingsDebitCharge(),
      getWalletReserveInstalments(),
    ]);
    const base = row ? fromRow(row) : DEFAULT_LOAN_TERMS;
    const terms: LoanTerms = { ...base, walletReserveInstalments, lateFeeDailyPercent: lateFeeDaily.percent, insurancePercent, insuranceCover, requireDirectDebit, savingsDebitCharge, savingsPlans, ...outright, paymentFrequencies, dailyRestDay };
    cache = { at: Date.now(), terms };
    return { ...terms, updatedAt: row?.updatedAt.toISOString() ?? null };
  } catch {
    return { ...DEFAULT_LOAN_TERMS, updatedAt: null };
  }
}

const money = (max: number) => z.number().min(0).max(max);

export const loanTermsSchema = z
  .object({
    repaymentIntervalDays: z.number().int().refine((d) => REPAYMENT_FREQUENCIES.some((f) => f.days === d), 'Choose a payment frequency.'),
    repaymentDayOfWeek: z.number().int().min(0).max(6).nullable(),
    interestRatePercent: z.number().min(0).max(20),
    processingFee: money(1_000_000),
    healthInsuranceFee: money(1_000_000),
    insurancePercent: z.number().min(0).max(50).optional(),
    insuranceCover: z.array(z.string().trim().min(1).max(200)).max(12).optional(),
    requireDirectDebit: z.boolean().optional(),
    savingsDebitCharge: z.boolean().optional(),
    lateFeeDailyPercent: z.number().min(0).max(10).optional(),
    walletReserveInstalments: z.number().int().min(0).max(12).optional(),
    outrightInsurance: z.boolean().optional(),
    outrightProcessingFee: z.boolean().optional(),
    paymentFrequencies: z.array(z.number().int().refine((d) => (CUSTOMER_FREQUENCIES as readonly number[]).includes(d))).min(1, 'Keep at least one way to pay switched on.').optional(),
    dailyRestDay: z.number().int().min(0).max(6).nullable().optional(),
    savingsPerDay: money(100_000),
    tenureOptions: z.array(z.number().int().min(1).max(36)).min(1).max(8),
    defaultTenure: z.number().int().min(1).max(36),
    lateFeePercent: z.number().min(0).max(20),
    gracePeriodDays: z.number().int().min(0).max(30),
    minLoanAmount: money(100_000_000),
    maxLoanAmount: money(100_000_000),
    minMonthlyIncome: money(100_000_000),
    deliveryFeeLagos: money(1_000_000),
    deliveryFeeOtherStates: money(1_000_000),
    outrightDeliveryFeeLagos: money(1_000_000),
    outrightDeliveryFeeOtherStates: money(1_000_000),
    maxRepaymentToIncomePercent: z.number().min(5).max(100),
    collectionRetries: z.number().int().min(1).max(10),
    missedPaymentsBeforeDefault: z.number().int().min(1).max(20),
    maxBankAccounts: z.number().int().min(1).max(5),
    maxPlanChanges: z.number().int().min(0).max(10),
    level1MaxLoan: money(100_000_000),
    level1MaxBikes: z.number().int().min(0).max(50),
    level2MaxLoan: money(100_000_000),
    level2MaxBikes: z.number().int().min(0).max(50),
    level3MaxLoan: money(100_000_000),
    level3MaxBikes: z.number().int().min(0).max(50),
    savingsPlans: savingsPlanSettingsSchema.optional(),
  })
  .refine((t) => t.level1MaxLoan <= t.level2MaxLoan && t.level2MaxLoan <= t.level3MaxLoan, { message: 'Each level should allow at least as much as the level before.', path: ['level2MaxLoan'] })
  .refine((t) => t.level1MaxBikes <= t.level2MaxBikes && t.level2MaxBikes <= t.level3MaxBikes, { message: 'Each level should allow at least as many bikes as the level before.', path: ['level2MaxBikes'] })
  .refine((t) => t.tenureOptions.includes(t.defaultTenure), { message: 'The default plan length must be one of the options.', path: ['defaultTenure'] })
  .refine((t) => t.minLoanAmount <= t.maxLoanAmount, { message: 'The minimum loan must not be more than the maximum.', path: ['minLoanAmount'] });

export async function saveLoanTerms(input: z.infer<typeof loanTermsSchema>, adminId: string): Promise<LoanTerms> {
  const { savingsPlans, insurancePercent, insuranceCover, requireDirectDebit, savingsDebitCharge, lateFeeDailyPercent, walletReserveInstalments, outrightInsurance, outrightProcessingFee, paymentFrequencies, dailyRestDay, ...rest } = input;
  const data = {
    ...rest,
    savingsPerDay: 0,
    // A weekday only applies to weekly and fortnightly plans.
    // Weekly plans keep their weekday whenever riders can choose weekly.
    repaymentDayOfWeek: rest.repaymentIntervalDays === 7 || rest.repaymentIntervalDays === 14 || paymentFrequencies?.includes(7) ? rest.repaymentDayOfWeek : null,
    tenureOptions: [...new Set(rest.tenureOptions)].sort((a, b) => a - b),
    updatedBy: adminId,
  };
  const row = await prisma.loanSettings.upsert({ where: { id: 'default' }, create: { id: 'default', ...data }, update: data });
  if (savingsPlans) {
    await prisma.systemConfig.upsert({
      where: { key: SAVINGS_PLANS_CONFIG_KEY },
      create: { key: SAVINGS_PLANS_CONFIG_KEY, value: JSON.stringify(savingsPlans) },
      update: { value: JSON.stringify(savingsPlans) },
    });
  }
  if (insurancePercent != null) {
    await prisma.systemConfig.upsert({
      where: { key: INSURANCE_CONFIG_KEY },
      create: { key: INSURANCE_CONFIG_KEY, value: String(insurancePercent) },
      update: { value: String(insurancePercent) },
    });
  }
  if (lateFeeDailyPercent != null) {
    // Applies to plans approved from the first time it's set (riders agreed the terms of their day).
    const current = await getLateFeeDaily();
    const value = JSON.stringify({ percent: lateFeeDailyPercent, since: current.since ?? new Date().toISOString() });
    await prisma.systemConfig.upsert({ where: { key: LATE_FEE_DAILY_KEY }, create: { key: LATE_FEE_DAILY_KEY, value }, update: { value } });
  }
  if (walletReserveInstalments != null) {
    const value = String(walletReserveInstalments);
    await prisma.systemConfig.upsert({ where: { key: WALLET_RESERVE_KEY }, create: { key: WALLET_RESERVE_KEY, value }, update: { value } });
  }
  if (requireDirectDebit != null) {
    const value = requireDirectDebit ? 'true' : 'false';
    await prisma.systemConfig.upsert({ where: { key: REQUIRE_DIRECT_DEBIT_KEY }, create: { key: REQUIRE_DIRECT_DEBIT_KEY, value }, update: { value } });
  }
  if (savingsDebitCharge != null) {
    const value = savingsDebitCharge ? 'true' : 'false';
    await prisma.systemConfig.upsert({ where: { key: SAVINGS_DEBIT_CHARGE_KEY }, create: { key: SAVINGS_DEBIT_CHARGE_KEY, value }, update: { value } });
  }
  if (insuranceCover) {
    const value = JSON.stringify(insuranceCover);
    await prisma.systemConfig.upsert({ where: { key: INSURANCE_COVER_KEY }, create: { key: INSURANCE_COVER_KEY, value }, update: { value } });
  }
  if (outrightInsurance != null || outrightProcessingFee != null) {
    const current = await getOutrightCharges();
    const value = JSON.stringify({
      outrightInsurance: outrightInsurance ?? current.outrightInsurance,
      outrightProcessingFee: outrightProcessingFee ?? current.outrightProcessingFee,
    });
    await prisma.systemConfig.upsert({ where: { key: OUTRIGHT_CHARGES_KEY }, create: { key: OUTRIGHT_CHARGES_KEY, value }, update: { value } });
  }
  if (paymentFrequencies?.length) {
    const value = JSON.stringify([...new Set(paymentFrequencies)].sort((a, b) => a - b));
    await prisma.systemConfig.upsert({ where: { key: PAYMENT_FREQUENCIES_KEY }, create: { key: PAYMENT_FREQUENCIES_KEY, value }, update: { value } });
  }
  if (dailyRestDay !== undefined) {
    const value = dailyRestDay === null ? 'none' : String(dailyRestDay);
    await prisma.systemConfig.upsert({ where: { key: DAILY_REST_DAY_KEY }, create: { key: DAILY_REST_DAY_KEY, value }, update: { value } });
  }
  const latestPlans = savingsPlans ?? (await getSavingsPlansFromConfig());
  cache = null;
  return { ...fromRow(row), insurancePercent: insurancePercent ?? (await getInsurancePercent()), insuranceCover: insuranceCover ?? (await getInsuranceCover()), requireDirectDebit: requireDirectDebit ?? (await getRequireDirectDebit()), savingsDebitCharge: savingsDebitCharge ?? (await getSavingsDebitCharge()), lateFeeDailyPercent: (await getLateFeeDaily()).percent, walletReserveInstalments: await getWalletReserveInstalments(), savingsPlans: latestPlans, ...(await getOutrightCharges()), paymentFrequencies: await getPaymentFrequencies(), dailyRestDay: await getDailyRestDay() };
}

/** The terms copied onto a new loan. The insurance is saved as the ₦ amount for this bike's price. */
export function loanSnapshot(terms: LoanTerms, deliveryFee = 0, principal = 0) {
  return {
    deliveryFee,
    interestRate: terms.interestRatePercent,
    serviceFee: terms.processingFee,
    repaymentIntervalDays: terms.repaymentIntervalDays,
    // Weekly / fortnightly: the payment weekday. Daily: the rest day (no payment that weekday).
    repaymentDayOfWeek: terms.repaymentIntervalDays === 1
      ? dailyRestDayOf(1, terms.dailyRestDay)
      : terms.repaymentIntervalDays === 7 || terms.repaymentIntervalDays === 14 ? terms.repaymentDayOfWeek : null,
    processingFee: terms.processingFee,
    healthInsuranceFee: insuranceFor(principal, terms),
    savingsPerDay: terms.savingsPerDay,
    lateFeePercent: terms.lateFeePercent,
    gracePeriodDays: terms.gracePeriodDays,
  };
}

/** Rebuild the quote terms from a saved loan (its own copy, not today's settings). */
export function termsOfLoan(loan: {
  interestRate: unknown; repaymentIntervalDays: number; repaymentDayOfWeek: number | null; processingFee: unknown; healthInsuranceFee: unknown; savingsPerDay: unknown;
}) {
  // deliveryFee is passed to quotePlan separately (see loan-engine).
  return {
    interestRatePercent: Number(loan.interestRate),
    repaymentIntervalDays: loan.repaymentIntervalDays,
    dailyRestDay: dailyRestDayOf(loan.repaymentIntervalDays, loan.repaymentDayOfWeek),
    processingFee: Number(loan.processingFee),
    healthInsuranceFee: Number(loan.healthInsuranceFee),
    savingsPerDay: Number(loan.savingsPerDay),
  };
}
