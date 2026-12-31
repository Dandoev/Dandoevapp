import prisma from './prisma';
import logger from './logger';
import { enqueueNotification } from './queue';
import { getLateFeeDaily, getLoanTerms } from './loan-settings';
import { restoreCaughtUpPlans } from './plan-recovery';

const DAY = 86_400_000;

/**
 * When a payment's grace runs out: the end of the last grace day. Due dates are stored as the
 * start of the due day, so with 1 grace day a payment due Monday can be paid in full until the
 * end of Tuesday, and the late fee is added on Wednesday's run.
 */
export function graceEndsAt(dueDate: Date, graceDays: number): Date {
    const d = new Date(dueDate);
    d.setDate(d.getDate() + graceDays + 1);
    return d;
}

/**
 * The late fee on a payment `now`: the late-fee % on the first late day, plus the daily extra
 * for each further day (e.g. 2%, 3%, 4%…). 0 while still in grace.
 */
export function lateFeeAt(unpaid: number, latePercent: number, dailyPercent: number, graceEnds: Date, now: Date): number {
    if (graceEnds >= now || unpaid <= 0) return 0;
    const daysAfter = Math.floor((now.getTime() - graceEnds.getTime()) / DAY);
    return Math.round(unpaid * ((latePercent + dailyPercent * daysAfter) / 100));
}

/**
 * Sweeps all upcoming repayments and identifies those that are past their due date
 * including the grace period. Marks them as 'overdue' and applies late fees.
 */
export async function runOverdueSweep(now: Date = new Date()) {
    const log = logger.child({ service: 'overdue-sweep', timestamp: now.toISOString() });
    log.info('Starting overdue detection sweep...');

    // Calculate the cutoff date (DueDate + GracePeriod)
    // If DueDate + GracePeriod < Now, then it's overdue.
    // Equivalent: DueDate < Now - GracePeriod
    // Each loan has its own grace period (copied from Loan Settings when it was applied for),
    // so fetch everything past due and check each loan's grace period below.
    const cutoffDate = new Date(now);

    try {
        // Admin → Loan Settings: overdue payments that put a plan in default.
        const { missedPaymentsBeforeDefault: toDefault } = await getLoanTerms();
        const pastDueRepayments = await prisma.repayment.findMany({
            where: {
                // Not paid in full, and not penalised yet: the late fee is charged once per payment.
                status: { in: ['upcoming', 'failed', 'partial'] },
                lateFee: 0,
                dueDate: { lt: cutoffDate },
                // Only plans whose bike the customer has received (repayments start that day).
                // Not deleted accounts (a force delete writes off what they owed).
                loanRelation: { disbursedAt: { not: null }, user: { NOT: { email: { endsWith: '@deleted.invalid' } } } },
            },
            include: {
                loanRelation: {
                    include: { user: true }
                }
            }
        });

        log.info({ count: pastDueRepayments.length }, 'Found potential overdue repayments');

        let updatedCount = 0;

        for (const repayment of pastDueRepayments) {
            const graceEnds = graceEndsAt(repayment.dueDate, repayment.loanRelation.gracePeriodDays);
            if (graceEnds >= now) continue; // still within this loan's grace period
            try {
                // The fee is a share of what is still unpaid on this payment (Loan Settings, copied onto the loan).
                const amount = Math.max(0, Number(repayment.amount) - Number(repayment.amountPaid ?? 0));
                const lateFee = Math.round(amount * (Number(repayment.loanRelation.lateFeePercent) / 100));

                const penalised = await prisma.$transaction(async (tx) => {
                    // 1. Mark it overdue and add the fee. The guard makes this happen once, even if
                    //    two sweeps overlap or a payment lands at the same moment.
                    const marked = await tx.repayment.updateMany({
                        where: { id: repayment.id, lateFee: 0, status: { in: ['upcoming', 'failed', 'partial'] } },
                        data: { status: 'overdue', lateFee },
                    });
                    if (marked.count === 0) return false;

                    // 3. Status Check: Default logic
                    const overdueForLoan = await tx.repayment.count({
                        where: {
                            loanId: repayment.loanId,
                            status: 'overdue'
                        }
                    });

                    // Mark the entire loan as defaulted. The status is checked in the update itself: an earlier
                    // payment in this same run may already have done it.
                    const nowDefaulted = overdueForLoan >= toDefault
                        ? await tx.loan.updateMany({
                            where: { id: repayment.loanId, status: { notIn: ['defaulted', 'completed'] } },
                            data: { 
                                status: 'defaulted' as const,
                                adminNotes: (repayment.loanRelation.adminNotes || '') + '\nSystem: Marked as defaulted due to 3+ overdue installments.'
                            }
                        })
                        : { count: 0 };
                    if (nowDefaulted.count > 0) {

                        // Notify Buyer about default
                        await enqueueNotification({
                            userId: repayment.userId,
                            type: 'loan_defaulted',
                            title: 'Your plan is in default',
                            message: `You have missed ${toDefault} or more payments, so your plan is now in default. Your guarantors have been told, and recovery may follow. Pay now in the app, or contact us to agree a way forward.`,
                            channels: ['email', 'push', 'sms']
                        });

                        // Notify ALL assigned guarantors
                        const assignedGuarantors = await tx.guarantor.findMany({
                            where: { loanId: repayment.loanId, status: 'accepted' }
                        });

                        for (const guarantor of assignedGuarantors) {
                            if (guarantor.email || guarantor.phone) {
                                const borrower = repayment.loanRelation.user.firstName || 'the customer you vouched for';
                                await enqueueNotification({
                                    userId: repayment.userId, // context only: delivered to the guarantor below
                                    to: { email: guarantor.email, phone: guarantor.phone },
                                    type: 'guarantor_notice',
                                    title: `${borrower}'s DandoEv plan is in default`,
                                    message: `Hello ${guarantor.fullName.split(' ')[0]}, you're a guarantor for ${borrower}. They have missed ${toDefault} or more payments on their DandoEv bike plan, so it is now in default. Please speak with them about bringing it up to date. Our team may contact you about this.`,
                                    channels: ['email', 'sms']
                                });
                            }
                        }

                        // 4. Log the default in AuditLog
                        await tx.auditLog.create({
                            data: {
                                userId: repayment.userId,
                                action: 'loan_defaulted',
                                resource: 'loan',
                                resourceId: repayment.loanId,
                                details: `Loan automatically marked as DEFAULTED: ${overdueForLoan} overdue installments (limit ${toDefault}).`,
                            }
                        });

                        // 5. Open a Recovery Case. A plan has one: if it was in default before, that case opens again.
                        const opened = { create: { action: 'loan_defaulted', notes: 'System: Recovery case automatically opened due to default.' } };
                        await tx.recoveryCase.upsert({
                            where: { loanId: repayment.loanId },
                            update: { status: 'active', stage: 'initial_notice', totalAtRisk: amount, openedAt: now, closedAt: null, resolution: null, activities: opened },
                            create: {
                                loanId: repayment.loanId,
                                status: 'active',
                                stage: 'initial_notice',
                                totalAtRisk: amount, // Start with this installment's risk, or calculate full loan? 
                                // Actually, totalAtRisk should be full outstanding.
                                activities: opened
                            }
                        });

                        log.warn({ loanId: repayment.loanId }, 'Loan marked as DEFAULTED and Recovery Case initiated');
                    }
                    return true;
                });
                if (!penalised) continue;

                // 2. Tell the customer, once, after the fee is saved.
                await enqueueNotification({
                    userId: repayment.userId,
                    type: 'overdue_payment',
                    title: 'Your payment is overdue',
                    message: lateFee > 0
                        ? `Your ₦${amount.toLocaleString()} payment is overdue, so a ₦${lateFee.toLocaleString()} late fee has been added. You now owe ₦${(amount + lateFee).toLocaleString()}. Pay in the app to bring your plan up to date.`
                        : `Your ₦${amount.toLocaleString()} payment is overdue. Pay in the app to bring your plan up to date.`,
                    channels: ['email', 'push', 'sms']
                }).catch((err) => log.warn({ error: err.message, repaymentId: repayment.id }, 'Could not queue overdue notice'));

                updatedCount++;
            } catch (err: any) {
                log.error({ error: err.message, repaymentId: repayment.id }, 'Failed to process overdue repayment');
            }
        }

        // Each further day a payment stays unpaid adds the daily extra (Loan Settings), e.g. 2% on
        // the first day it is late, then 3%, 4%… Worked out from the dates, so a second run on the
        // same day (Collect now) never adds it twice. Only plans approved since it was set.
        const daily = await getLateFeeDaily();
        let raised = 0;
        if (daily.percent > 0 && daily.since) {
            const overdue = await prisma.repayment.findMany({
                where: { status: 'overdue', loanRelation: { approvedAt: { gte: new Date(daily.since) }, disbursedAt: { not: null } } },
                select: { id: true, dueDate: true, amount: true, amountPaid: true, lateFee: true, loanRelation: { select: { gracePeriodDays: true, lateFeePercent: true } } },
            });
            for (const r of overdue) {
                const graceEnds = graceEndsAt(r.dueDate, r.loanRelation.gracePeriodDays);
                if (graceEnds >= now) continue;
                const unpaid = Math.max(0, Number(r.amount) - Number(r.amountPaid ?? 0));
                const target = lateFeeAt(unpaid, Number(r.loanRelation.lateFeePercent), daily.percent, graceEnds, now);
                if (target <= Number(r.lateFee)) continue;
                const up = await prisma.repayment.updateMany({ where: { id: r.id, status: 'overdue', lateFee: { lt: target } }, data: { lateFee: target } });
                raised += up.count;
            }
        }

        // Plans that caught up go back to active.
        const restored = await restoreCaughtUpPlans();

        log.info({ updatedCount, raised, restored }, 'Overdue sweep completed');
        return updatedCount;
    } catch (error: any) {
        log.error({ error: error.message }, 'Global overdue sweep failed');
        throw error;
    }
}
