import prisma from './prisma';
import logger from './logger';
import { enqueueNotification } from './queue';

/**
 * Finds upcoming payments due in the next 24 hours and sends reminders.
 */
export async function runRepaymentReminders() {
    const log = logger.child({ service: 'repayment-reminders' });

    // Target: due in next 24 hours
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    
    // Start of current day to end of tomorrow
    const now = new Date();
    
    try {
        const upcoming = await prisma.repayment.findMany({
            where: {
                status: 'upcoming',
                dueDate: {
                    gte: now,
                    lte: tomorrow
                },
                // Only plans whose bike the customer has received (repayments start that day).
                // Not deleted accounts (a force delete writes off what they owed).
                loanRelation: { disbursedAt: { not: null }, user: { NOT: { email: { endsWith: '@deleted.invalid' } } } },
            },
            include: {
                loan: true, // This is the 'User' relation on Repayment
                loanRelation: true
            }
        });

        log.info({ count: upcoming.length }, 'Found upcoming repayments for reminders');

        for (const repayment of upcoming) {
            await enqueueNotification({
                userId: repayment.userId,
                type: 'repayment_reminder',
                title: 'Payment due tomorrow',
                message: `Your ₦${Number(repayment.amount).toLocaleString()} payment is due tomorrow, ${repayment.dueDate.toLocaleDateString('en-NG', { weekday: 'long', day: 'numeric', month: 'long' })}. Top up your wallet today so it's paid automatically.`,
                channels: ['push', 'email']
            });
        }

        return upcoming.length;
    } catch (error: any) {
        log.error({ error: error.message }, 'Failed to process reminders');
        throw error;
    }
}
