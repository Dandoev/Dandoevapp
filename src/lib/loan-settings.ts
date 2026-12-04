// ============================================================
// Loan Settings store (server only). One database row; defaults until an admin saves.
// ============================================================
import { z } from 'zod';
import prisma from './prisma';
import { DEFAULT_LOAN_TERMS, REPAYMENT_FREQUENCIES, type LoanTerms } from './loan-terms';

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
    savingsPerDay: Number(row.savingsPerDay),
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

/** Current terms for new applications. Falls back to the defaults if the table isn't there yet. */
export async function getLoanTerms(): Promise<LoanTerms & { updatedAt: string | null }> {
  if (cache && Date.now() - cache.at < CACHE_MS) return { ...cache.terms, updatedAt: null };
  try {
    const row = await prisma.loanSettings.findUnique({ where: { id: 'default' } });
    const terms = row ? fromRow(row) : DEFAULT_LOAN_TERMS;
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
  })
  .refine((t) => t.level1MaxLoan <= t.level2MaxLoan && t.level2MaxLoan <= t.level3MaxLoan, { message: 'Each level should allow at least as much as the level before.', path: ['level2MaxLoan'] })
  .refine((t) => t.level1MaxBikes <= t.level2MaxBikes && t.level2MaxBikes <= t.level3MaxBikes, { message: 'Each level should allow at least as many bikes as the level before.', path: ['level2MaxBikes'] })
  .refine((t) => t.tenureOptions.includes(t.defaultTenure), { message: 'The default plan length must be one of the options.', path: ['defaultTenure'] })
  .refine((t) => t.minLoanAmount <= t.maxLoanAmount, { message: 'The minimum loan must not be more than the maximum.', path: ['minLoanAmount'] });

export async function saveLoanTerms(input: z.infer<typeof loanTermsSchema>, adminId: string): Promise<LoanTerms> {
  const data = {
    ...input,
    // A weekday only applies to weekly and fortnightly plans.
    repaymentDayOfWeek: input.repaymentIntervalDays === 7 || input.repaymentIntervalDays === 14 ? input.repaymentDayOfWeek : null,
    tenureOptions: [...new Set(input.tenureOptions)].sort((a, b) => a - b),
    updatedBy: adminId,
  };
  const row = await prisma.loanSettings.upsert({ where: { id: 'default' }, create: { id: 'default', ...data }, update: data });
  cache = null;
  return fromRow(row);
}

/** The terms copied onto a new loan. */
export function loanSnapshot(terms: LoanTerms, deliveryFee = 0) {
  return {
    deliveryFee,
    interestRate: terms.interestRatePercent,
    serviceFee: terms.processingFee,
    repaymentIntervalDays: terms.repaymentIntervalDays,
    repaymentDayOfWeek: terms.repaymentDayOfWeek,
    processingFee: terms.processingFee,
    healthInsuranceFee: terms.healthInsuranceFee,
    savingsPerDay: terms.savingsPerDay,
    lateFeePercent: terms.lateFeePercent,
    gracePeriodDays: terms.gracePeriodDays,
  };
}

/** Rebuild the quote terms from a saved loan (its own copy, not today's settings). */
export function termsOfLoan(loan: {
  interestRate: unknown; repaymentIntervalDays: number; processingFee: unknown; healthInsuranceFee: unknown; savingsPerDay: unknown;
}) {
  // deliveryFee is passed to quotePlan separately (see loan-engine).
  return {
    interestRatePercent: Number(loan.interestRate),
    repaymentIntervalDays: loan.repaymentIntervalDays,
    processingFee: Number(loan.processingFee),
    healthInsuranceFee: Number(loan.healthInsuranceFee),
    savingsPerDay: Number(loan.savingsPerDay),
  };
}
