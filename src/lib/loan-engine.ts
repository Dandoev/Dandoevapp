import { daysPerPayment, quotePlan, repaymentDueDates } from './loan-terms';
import { termsOfLoan } from './loan-settings';
import { type TxClient } from './prisma-types';

export interface ScheduleLoan {
    id: string;
    userId: string;
    loanAmount: unknown;
    interestRate: unknown;
    tenure: number;
    repaymentIntervalDays: number;
    repaymentDayOfWeek: number | null;
    processingFee: unknown;
    healthInsuranceFee: unknown;
    savingsPerDay: unknown;
    deliveryFee: unknown;
}

/**
 * Create the repayment schedule for an approved loan, from the terms the loan was
 * applied for on (its own copy, not today's Loan Settings).
 *
 * Compulsory savings are part of each repayment and are moved to locked savings when the
 * repayment is paid (see savingsPerRepayment). No separate daily savings records are
 * created any more: those charged the customer's savings a second time.
 */
/**
 * Plans approved from now: each payment includes the compulsory savings (the rider pays them,
 * e.g. ₦2,812 + ₦1,000), and the savings part goes to their locked savings when it's paid.
 * The amount per payment is kept per loan, so "repaid so far" can leave it out.
 * Older plans keep the payment they signed up for.
 */
export const SAVINGS_IN_PAYMENT_PREFIX = 'loan_savings_in_payments:';

export async function savingsInPayments(db: Pick<TxClient, 'systemConfig'>, loanIds: string[]): Promise<Map<string, number>> {
    if (!loanIds.length) return new Map();
    const rows = await db.systemConfig.findMany({ where: { key: { in: loanIds.map((id) => SAVINGS_IN_PAYMENT_PREFIX + id) } } });
    return new Map(rows.map((r) => [r.key.slice(SAVINGS_IN_PAYMENT_PREFIX.length), Number(r.value) || 0]));
}

export async function generateSchedule(tx: TxClient, loan: ScheduleLoan, startDate: Date = new Date()) {
    const terms = termsOfLoan(loan);
    const quote = quotePlan(Number(loan.loanAmount), loan.tenure, terms, Number(loan.deliveryFee));
    const paidByRider = (await tx.systemConfig.findUnique({ where: { key: 'plan_savings_paid_by_rider' } }))?.value !== 'false';
    const savings = paidByRider
        ? savingsPerRepayment({ savingsPerDay: loan.savingsPerDay, repaymentIntervalDays: quote.repaymentIntervalDays, repaymentDayOfWeek: loan.repaymentDayOfWeek })
        : 0;
    if (savings > 0) {
        const key = SAVINGS_IN_PAYMENT_PREFIX + loan.id;
        await tx.systemConfig.upsert({ where: { key }, create: { key, value: String(savings) }, update: { value: String(savings) } });
    }
    const dueDates = repaymentDueDates(startDate, quote.numberOfInstallments, quote.repaymentIntervalDays, loan.repaymentDayOfWeek);

    await tx.repayment.createMany({
        data: dueDates.map((dueDate, i) => ({
            loanId: loan.id,
            userId: loan.userId,
            installmentNumber: i + 1,
            amount: quote.installmentAmount + savings,
            amountPaid: 0,
            dueDate,
            status: 'upcoming' as const,
        })),
    });

    const totalDays = loan.tenure * 30;

    await tx.loan.update({
        where: { id: loan.id },
        data: {
            monthlyRepayment: quote.installmentAmount,
            totalRepayable: quote.totalRepayable,
            numberOfInstallments: quote.numberOfInstallments,
        },
    });

    return { totalInstallments: quote.numberOfInstallments, totalDays, installmentAmount: quote.installmentAmount, firstDueDate: dueDates[0] ?? null };
}

/** Savings moved to locked savings when one repayment of this loan is paid. */
export function savingsPerRepayment(loan: { savingsPerDay: unknown; repaymentIntervalDays: number; repaymentDayOfWeek: number | null }): number {
    const perDay = Number(loan.savingsPerDay);
    return Math.round(perDay * daysPerPayment(loan.repaymentIntervalDays, loan.repaymentDayOfWeek));
}
