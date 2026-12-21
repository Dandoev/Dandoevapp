import { remindRidersWithoutDirectDebit } from '../direct-debit';
import { runDailySavingsSweep, runRepaymentCollectionSweep } from '../collection-service';
import { runOverdueSweep } from '../overdue-service';
import { runRepaymentReminders } from '../reminder-service';
import logger from '../logger';
import { releaseDueSavings, runDueCredits } from '../customer-credits';
import { runSavingsGoals } from '../savings-goals';

export type DailyOpsResult = {
    savings: unknown;
    collection: { successCount: number; failCount: number } | unknown;
    overdue: number;
    reminders: number;
    /** Dated payments from DandoEV sent today. */
    credits?: number;
    /** Customers whose locked savings were released (plan finished). */
    savingsReleased?: number;
    savingsGoals?: { collected: number; missed: number; released: number };
    /** Riders with a bike but no direct debit, sent the weekly set-up link. */
    directDebitReminders?: number;
};

/**
 * The daily run: savings, repayment collection, overdue fees, then reminders.
 * Started automatically at the time set in Admin → Loan Settings (see daily-ops-schedule),
 * or by hand from the admin (POST /api/admin/system/sweep). Throws if a step fails.
 */
export async function performDailyOps(now: Date = new Date()): Promise<DailyOpsResult> {
    const log = logger.child({ worker: 'daily-ops' });
    log.info('Starting daily operations sweep collection...');

    try {
        // 1. Collect daily savings from user wallets
        const savings = await runDailySavingsSweep(now);
        log.info(savings, 'Daily savings sweep finished');

        // 2. Collect BNPL repayments due today or earlier
        const collection = await runRepaymentCollectionSweep(now);
        log.info(collection, 'BNPL repayment collection sweep finished');

        // 3. Detect overdue payments and apply fees
        const overdue = await runOverdueSweep(now);
        log.info({ overdueCount: overdue }, 'Overdue detection sweep finished');

        // 4. Send reminders for tomorrow's payments
        const reminders = await runRepaymentReminders();
        log.info({ reminderCount: reminders }, 'Repayment reminders sent');

        // 5. Payments from DandoEV dated for today (bonuses, refunds…). Never stops the run.
        const credits = await runDueCredits().catch((e) => { log.error({ error: (e as Error).message }, 'Dated credits failed'); return 0; });

        // 6. Release locked savings of customers whose plan is over.
        const savingsReleased = await releaseDueSavings(now).catch((e) => { log.error({ error: (e as Error).message }, 'Savings release failed'); return 0; });

        // 7. Savings plans customers started themselves: today's savings, and plans that end today.
        const savingsGoals = await runSavingsGoals(now).catch((e) => { log.error({ error: (e as Error).message }, 'Savings plans failed'); return null; });

        // 8. Riders with their bike but no direct debit: the set-up link, once a week.
        const directDebitReminders = await remindRidersWithoutDirectDebit().catch((e) => { log.error({ error: (e as Error).message }, 'Direct-debit reminders failed'); return 0; });

        log.info({ credits, savingsReleased, savingsGoals, directDebitReminders }, 'Daily operations sweep completed successfully');
        return { savings, collection, overdue: Number(overdue) || 0, reminders: Number(reminders) || 0, credits, savingsReleased, ...(savingsGoals ? { savingsGoals } : {}), directDebitReminders };
    } catch (error) {
        log.error({ error: (error as Error).message }, 'Daily operations sweep failed');
        throw error;
    }
}
