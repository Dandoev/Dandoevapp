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
export async function generateSchedule(tx: TxClient, loan: ScheduleLoan, startDate: Date = new Date()) {
    const terms = termsOfLoan(loan);
    const quote = quotePlan(Number(loan.loanAmount), loan.tenure, terms, Number(loan.deliveryFee));
    const dueDates = repaymentDueDates(startDate, quote.numberOfInstallments, quote.repaymentIntervalDays, loan.repaymentDayOfWeek);

    await tx.repayment.createMany({
        data: dueDates.map((dueDate, i) => ({
            loanId: loan.id,
            userId: loan.userId,
            installmentNumber: i + 1,
            amount: quote.installmentAmount,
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
