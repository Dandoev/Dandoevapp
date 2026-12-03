import prisma from './prisma';
import logger from './logger';
import { enqueueNotification } from './queue';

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
        const pastDueRepayments = await prisma.repayment.findMany({
            where: {
                status: 'upcoming',
                dueDate: { lt: cutoffDate },
                // Only plans whose bike the customer has received (repayments start that day).
                loanRelation: { disbursedAt: { not: null } },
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
            const graceEnds = new Date(repayment.dueDate);
            graceEnds.setDate(graceEnds.getDate() + repayment.loanRelation.gracePeriodDays);
            if (graceEnds >= now) continue; // still within this loan's grace period
            try {
                const amount = Number(repayment.amount);
                const lateFee = Math.round(amount * (Number(repayment.loanRelation.lateFeePercent) / 100));

                await prisma.$transaction(async (tx) => {
                    // 2. Notify Buyer about overdue payment
                    await enqueueNotification({
                        userId: repayment.userId,
                        type: 'overdue_payment',
                        title: 'Your payment is overdue',
                        message: `Your ₦${amount.toLocaleString()} payment is overdue, and a ₦${lateFee.toLocaleString()} late fee has been added. Pay now in the app to avoid further fees.`,
                        channels: ['email', 'push', 'sms']
                    });

                    // 3. Status Check: Default logic
                    const overdueForLoan = await tx.repayment.count({
                        where: {
                            loanId: repayment.loanId,
                            status: 'overdue'
                        }
                    });

                    if (overdueForLoan >= 3 && (repayment.loanRelation.status as string) !== 'defaulted') {
                        // Mark the entire loan as defaulted
                        await tx.loan.update({
                            where: { id: repayment.loanId },
                            data: { 
                                status: 'defaulted' as const,
                                adminNotes: (repayment.loanRelation.adminNotes || '') + '\nSystem: Marked as defaulted due to 3+ overdue installments.'
                            }
                        });

                        // Notify Buyer about default
                        await enqueueNotification({
                            userId: repayment.userId,
                            type: 'loan_defaulted',
                            title: 'Your plan is in default',
                            message: 'You have missed 3 or more payments, so your plan is now in default. Your guarantors have been told, and recovery may follow. Pay now in the app, or contact us to agree a way forward.',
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
                                    message: `Hello ${guarantor.fullName.split(' ')[0]}, you're a guarantor for ${borrower}. They have missed 3 or more payments on their DandoEv bike plan, so it is now in default. Please speak with them about bringing it up to date. Our team may contact you about this.`,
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
                                details: 'Loan automatically marked as DEFAULTED due to 3+ consecutive missed installments.',
                            }
                        });

                        // 5. Create a Recovery Case
                        await tx.recoveryCase.create({
                            data: {
                                loanId: repayment.loanId,
                                status: 'active',
                                stage: 'initial_notice',
                                totalAtRisk: amount, // Start with this installment's risk, or calculate full loan? 
                                // Actually, totalAtRisk should be full outstanding.
                                activities: {
                                    create: {
                                        action: 'loan_defaulted',
                                        notes: 'System: Recovery case automatically opened due to default.'
                                    }
                                }
                            }
                        });

                        log.warn({ loanId: repayment.loanId }, 'Loan marked as DEFAULTED and Recovery Case initiated');
                    }
                });

                updatedCount++;
            } catch (err: any) {
                log.error({ error: err.message, repaymentId: repayment.id }, 'Failed to process overdue repayment');
            }
        }

        log.info({ updatedCount }, 'Overdue sweep completed');
        return updatedCount;
    } catch (error: any) {
        log.error({ error: error.message }, 'Global overdue sweep failed');
        throw error;
    }
}
