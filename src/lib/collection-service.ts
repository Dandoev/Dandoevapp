import prisma from './prisma';
import logger from './logger';
import { lockSavings, debitWalletForRepayment, creditLockedSavings } from './wallet';
import { chargePaystackAuthorization } from './paystack';
import { debitMandate, monoPaymentReference, MONO_MIN_DEBIT } from './mono-direct-debit';
import { chargeAuthorization, debitOutcome, DIRECT_DEBIT_SERVICE_CHARGE, PaystackDebitError, PAYSTACK_DEBIT_PREFIX, verifyDebit } from './paystack-direct-debit';
import { refreshMandate } from './mandate-service';
import { settleSuccessfulCharge } from './payment-settlement';
import { savingsPerRepayment } from './loan-engine';
import { getLoanTerms } from './loan-settings';
import type { TxClient } from './prisma-types';
import { enqueueNotification } from './queue';
import { naira } from './customer-notice';
import { alertFinance } from './paystack-balance';

/**
 * Sweeps all pending DailySaving records for a given date (default today).
 * Attempts to auto-debit the user's main wallet.
 */
export async function runDailySavingsSweep(targetDate: Date = new Date()) {
    const log = logger.child({ service: 'daily-savings-sweep', date: targetDate.toISOString().split('T')[0] });
    log.info('Starting daily savings collection sweep...');

    // Normalize date to midnight for comparison
    const startOfDay = new Date(targetDate);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(targetDate);
    endOfDay.setHours(23, 59, 59, 999);

    try {
        // Find all pending savings for today or before (catch up)
        const pendingSavings = await prisma.dailySaving.findMany({
            where: {
                status: 'pending',
                date: { lte: endOfDay }
            },
            include: {
                user: {
                    include: { wallet: true }
                }
            }
        });

        log.info({ count: pendingSavings.length }, 'Found pending daily savings records');

        let collectedCount = 0;
        let missedCount = 0;

        for (const record of pendingSavings) {
            try {
                const wallet = record.user.wallet;
                const walletBalance = wallet ? Number(wallet.mainBalance) : 0;
                const amount = Number(record.amount);

                // --- Path 1: Sufficient wallet balance ---
                if (walletBalance >= amount) {
                    await prisma.$transaction(async (tx) => {
                        await lockSavings(tx, record.userId, amount, `SAV-${record.id}`, `Daily Savings: ${record.date.toISOString().split('T')[0]}`);
                        await tx.dailySaving.update({
                            where: { id: record.id },
                            data: { status: 'collected', paymentRef: `WALLET-AUTO-${record.id}` }
                        });
                    });
                    collectedCount++;
                } else {
                    // --- Path 2: Try Paystack direct debit (card on file) ---
                    const userWithCard = await (prisma.user as any).findUnique({ 
                        where: { id: record.userId }, 
                        select: { email: true, paystackAuthCode: true } 
                    }) as any;

                    if (userWithCard?.paystackAuthCode) {
                        try {
                            const charge = await chargePaystackAuthorization({
                                authorization_code: userWithCard.paystackAuthCode,
                                email: userWithCard.email,
                                amount: amount * 100, // Paystack uses kobo
                                reference: `SAV-PSK-${record.id}`,
                                metadata: { saving_record_id: record.id, type: 'daily_savings' }
                            });

                            if (charge.status === 'success') {
                                // Paystack charged — credit the locked savings wallet
                                await prisma.$transaction(async (tx) => {
                                    await lockSavings(tx, record.userId, amount, charge.reference, `Daily Savings (Paystack): ${record.date.toISOString().split('T')[0]}`);
                                    await tx.dailySaving.update({
                                        where: { id: record.id },
                                        data: { status: 'collected', paymentRef: charge.reference }
                                    });
                                });
                                collectedCount++;
                                log.info({ userId: record.userId, reference: charge.reference }, 'Daily saving collected via Paystack direct debit');
                            } else {
                                throw new Error(`Charge status: ${charge.status}`);
                            }
                        } catch (chargeErr: any) {
                            log.warn({ userId: record.userId, error: chargeErr.message }, 'Paystack direct debit failed — marking as missed');
                            await prisma.dailySaving.update({ where: { id: record.id }, data: { status: 'missed' } });
                            missedCount++;
                        }
                    } else {
                        // --- Path 3: No card on file — mark as missed ---
                        await prisma.dailySaving.update({ where: { id: record.id }, data: { status: 'missed' } });
                        missedCount++;
                        log.warn({ userId: record.userId }, 'No card on file and insufficient wallet balance — saving missed');
                    }
                }
            } catch (err: any) {
                log.error({ error: err.message, recordId: record.id }, 'Failed to process daily saving record');
            }
        }

        log.info({ collectedCount, missedCount }, 'Daily savings sweep completed');
        return { collectedCount, missedCount };
    } catch (error: any) {
        log.error({ error: error.message }, 'Global daily savings sweep failed');
        throw error;
    }
}

/**
 * Catch-up function for missed savings.
 * Can be triggered manually or by a specific job.
 */
export async function retryMissedSavings(userId: string) {
    // Logic to find missed savings and try to collect them if wallet balance has increased
}

/**
 * Sweeps due BNPL Repayments and attempts auto-collection from wallet or linked card.
 */
export async function runRepaymentCollectionSweep(targetDate: Date = new Date()) {
    const log = logger.child({ service: 'repayment-sweep', date: targetDate.toISOString().split('T')[0] });
    log.info('Starting BNPL repayment collection sweep...');

    const endOfToday = new Date(targetDate);
    endOfToday.setHours(23, 59, 59, 999);

    try {
        // Everything due and unpaid is tried in every run, oldest first, so all the money owed is
        // taken as soon as there is money (nothing waits for the overdue step).
        // Admin → Loan Settings "tries" only limits how often the customer is told it failed.
        const { collectionRetries } = await getLoanTerms();
        const dueRepayments = await prisma.repayment.findMany({
            where: {
                dueDate: { lte: endOfToday },
                status: { in: ['upcoming', 'failed', 'partial', 'overdue'] },
                // Only plans whose bike the customer has received (repayments start that day).
                // Not deleted accounts (a force delete writes off what they owed).
                loanRelation: { disbursedAt: { not: null }, user: { NOT: { email: { endsWith: '@deleted.invalid' } } } },
            },
            include: {
                loanRelation: {
                    include: { user: { include: { wallet: true } } }
                }
            },
            orderBy: [{ dueDate: 'asc' }, { installmentNumber: 'asc' }],
        });

        log.info({ count: dueRepayments.length }, 'Found due repayments for collection');

        let successCount = 0;
        let failCount = 0;
        const failed: string[] = [];
        // Missed payments per customer, to send each one message (not one per payment).
        // The total is everything still owed; the message goes out while any payment is within the limit.
        const toTell = new Map<string, { count: number; total: number; send: boolean }>();

        for (const repayment of dueRepayments) {
            const who = repayment.loanRelation.user;
            const name = [who.firstName, who.lastName].filter(Boolean).join(' ') || who.email || 'A customer';
            try {
                // An earlier payment in this run may have used the wallet: look at what is left now,
                // so the next one goes to the bank instead of failing on money already spent.
                who.wallet = await prisma.wallet.findUnique({ where: { userId: who.id } });
                const result: any = await collectRepaymentById(repayment, { notify: false });
                if (result.success) successCount++;
                else {
                    failCount++;
                    if (result.status !== 'processing') {
                        const t = toTell.get(who.id) ?? { count: 0, total: 0, send: false };
                        const send = t.send || (result.notify === true && repayment.retryCount < collectionRetries);
                        toTell.set(who.id, { count: t.count + 1, total: t.total + Number(result.amount), send });
                    }
                    if (result.status !== 'processing') {
                        const tried = [result.card ? 'card declined' : 'no card', result.bankDebit ? 'bank debit failed' : 'no bank debit'].join(', ');
                        failed.push(`${name}: ${naira(result.amount)} (payment ${repayment.installmentNumber}${repayment.status === 'overdue' ? ', overdue' : ''}). Wallet ${naira(result.wallet)}, ${tried}.`);
                    }
                }
            } catch (err: any) {
                log.error({ error: err.message, repaymentId: repayment.id }, 'Repayment sweep loop failed');
                failCount++;
                failed.push(`${name}: payment ${repayment.installmentNumber} could not be collected (error: ${String(err.message).slice(0, 80)}).`);
            }
        }

        log.info({ successCount, failCount }, 'Repayment collection sweep completed');

        for (const [userId, t] of toTell) {
            if (!t.send) continue;
            await enqueueNotification({
                userId,
                type: 'payment_failed',
                title: "We couldn't take your payment",
                message: t.count === 1
                    ? `We couldn't collect ${naira(t.total)} for your payment. It shows as a minus in your wallet. Top up, or check your bank account or card in the app, to avoid a late fee.`
                    : `We couldn't collect ${naira(t.total)} for your ${t.count} payments due. It shows as a minus in your wallet. Top up with at least that amount, or check your bank account or card in the app, to avoid late fees.`,
                channels: ['push', 'email', 'whatsapp', 'sms'],
            }).catch((e: any) => log.warn({ error: e.message, userId }, 'Could not queue the missed-payment message'));
        }

        // Tell the super and finance admins which payments couldn't be taken (the customers are
        // told separately). One message per run.
        if (failed.length) {
            const shown = failed.slice(0, 8).join('\n');
            const more = failed.length > 8 ? `\n…and ${failed.length - 8} more.` : '';
            await alertFinance(
                'collection_failed',
                failed.length === 1 ? "A payment couldn't be collected today" : `${failed.length} payments couldn't be collected today`,
                `${shown}${more}\nThe customers were asked to top up their wallet. See Admin → Defaults.`,
                'defaults',
            ).catch((e: any) => log.warn({ error: e.message }, 'Could not alert admins about failed collections'));
        }
        return { successCount, failCount };
    } catch (error: any) {
        log.error({ error: error.message }, 'Global repayment sweep failed');
        throw error;
    }
}

/** Mark a repayment paid in full and move its compulsory savings to locked savings. */
async function markRepaymentCollected(tx: TxClient, repayment: any, amount: number, reference: string, label: string, onlyIfUnchanged = false) {
    const claimed = await tx.repayment.updateMany({
        // onlyIfUnchanged: a top-up may have just paid part of it, so `amount` would be too much.
        where: { id: repayment.id, status: { not: 'paid' }, ...(onlyIfUnchanged ? { amountPaid: repayment.amountPaid ?? 0 } : {}) },
        data: { status: 'paid', paidDate: new Date(), amountPaid: { increment: amount }, paymentReference: reference },
    });
    if (claimed.count === 0) return false;
    const savings = savingsPerRepayment(repayment.loanRelation);
    if (savings > 0) await creditLockedSavings(tx, repayment.userId, savings, reference, `Compulsory Savings allocation from Repayment (${label})`);
    return true;
}

/**
 * Collect one repayment: the wallet pays what it can, then only the rest is taken from each bank
 * account with a direct debit (Paystack or Mono) in turn, then the saved card. What is left after
 * all of them shows as a minus in the customer's wallet (wallet-owed.ts). A bank debit can finish later (webhook); while it is processing
 * nothing else is tried.
 */
/**
 * `opts.notify` false: don't message the customer about a failure here (the daily run sends
 * one message per customer for all their missed payments instead of one per payment).
 */
export async function collectRepaymentById(repayment: any, opts: { notify?: boolean } = {}) {
    const user = repayment.loanRelation.user;
    let amount = r2(Number(repayment.amount) + Number(repayment.lateFee) - Number(repayment.amountPaid ?? 0));
    const log = logger.child({ service: 'repayment-collection', repaymentId: repayment.id });

    try {
        // --- A bank debit for this repayment is still processing: wait for it (or check it) ---
        const inFlight = await prisma.paymentTransaction.findFirst({
            where: {
                repaymentId: repayment.id, status: 'pending', createdAt: { gte: new Date(Date.now() - 3 * 86_400_000) },
                OR: [{ provider: 'mono' }, { provider: 'paystack', providerRef: { startsWith: PAYSTACK_DEBIT_PREFIX } }],
            },
            orderBy: { createdAt: 'desc' },
            select: { id: true, provider: true, providerRef: true, createdAt: true, metadata: true },
        });
        if (inFlight) {
            const state = inFlight.provider === 'paystack' ? await checkPaystackDebit(inFlight, log) : 'pending';
            if (state === 'settled') return { success: true, method: 'direct_debit' };
            if (state === 'pending') return { success: false, status: 'processing' };
            // failed: carry on and try again below
        }

        // --- Try Wallet Debit ---
        let walletBalance = user.wallet ? Number(user.wallet.mainBalance) : 0;
        if (walletBalance >= amount) {
            const ref = `WAL-${repayment.id}-${Date.now()}`;
            await prisma.$transaction(async (tx) => {
                // Claim it first: if it was just paid another way, take nothing from the wallet.
                if (!(await markRepaymentCollected(tx, repayment, amount, ref, 'wallet', true))) throw new Error('ALREADY_PAID');
                await debitWalletForRepayment(tx, user.id, amount, repayment.id, `Loan Repayment #${repayment.installmentNumber} (Wallet)`);
            });
            await enqueueNotification({
                userId: user.id,
                type: 'payment_success',
                title: 'Payment received',
                message: `${naira(amount)} was taken from your wallet for payment ${repayment.installmentNumber} on your plan. Thank you.`,
                channels: ['push', 'email', 'whatsapp']
            });
            return { success: true, method: 'wallet' };
        }
        // Not enough for all of it: take what there is, and ask the bank for only the rest.
        if (walletBalance > 0) {
            const part = r2(walletBalance);
            const partPaid = r2(Number(repayment.amountPaid ?? 0) + part);
            const status = repayment.status === 'overdue' ? 'overdue' : 'partial';
            await prisma.$transaction(async (tx) => {
                const claimed = await tx.repayment.updateMany({
                    where: { id: repayment.id, status: { not: 'paid' }, amountPaid: repayment.amountPaid ?? 0 },
                    data: { amountPaid: { increment: part }, status },
                });
                if (claimed.count === 0) throw new Error('ALREADY_PAID');
                await debitWalletForRepayment(tx, user.id, part, repayment.id, `Loan Repayment #${repayment.installmentNumber} (Wallet, part payment)`);
            });
            log.info({ part }, 'Part of a repayment taken from the wallet');
            repayment = { ...repayment, amountPaid: partPaid, status };
            amount = r2(amount - part);
            walletBalance = 0;
        }

        // --- Try each bank account with a working direct debit (Paystack or Mono), oldest first ---
        // An account whose debit failed for this repayment in the last day is skipped (the next
        // one, or the card, is tried instead).
        const failedToday = await prisma.paymentTransaction.findMany({
            where: {
                repaymentId: repayment.id, status: 'failed', createdAt: { gte: new Date(Date.now() - 86_400_000) },
                OR: [{ provider: 'mono' }, { provider: 'paystack', providerRef: { startsWith: PAYSTACK_DEBIT_PREFIX } }],
            },
            select: { metadata: true },
        });
        const skip = new Set(failedToday.map((t) => (t.metadata as Record<string, unknown> | null)?.mandateId).filter(Boolean));
        const mandates = await prisma.debitMandate.findMany({
            where: {
                userId: user.id, status: 'ready', readyToDebit: true, endDate: { gte: new Date() },
                OR: [{ monoMandateId: { not: null } }, { authorizationCode: { not: null } }],
            },
            orderBy: { createdAt: 'asc' },
        });
        for (const mandate of mandates) {
            if (skip.has(mandate.id)) continue;
            if (mandate.provider !== 'paystack' && amount < MONO_MIN_DEBIT) continue;
            const result = mandate.provider === 'paystack'
                ? await debitPaystackMandate(mandate, user, repayment, amount, log)
                : await debitMonoMandate(mandate, user, repayment, amount, log);
            if (result === 'success') return { success: true, method: 'direct_debit' };
            if (result === 'processing') return { success: false, status: 'processing' };
            // failed: try the next account
        }

        // --- Try Paystack Charge ---
        if (user.paystackAuthCode) {
            try {
                const charge = await chargePaystackAuthorization({
                    authorization_code: user.paystackAuthCode,
                    email: user.email,
                    amount: Math.round(amount * 100),
                    reference: `RPY-${repayment.id}-${Date.now()}`,
                    metadata: { repayment_id: repayment.id, type: 'loan_repayment' }
                });

                if (charge.status === 'success') {
                    await prisma.$transaction((tx) => markRepaymentCollected(tx, repayment, amount, charge.reference, 'card'));
                    await enqueueNotification({
                        userId: user.id,
                        type: 'payment_success',
                        title: 'Payment received',
                        message: `${naira(amount)} was charged to your card for payment ${repayment.installmentNumber} on your plan. Thank you.`,
                        channels: ['push', 'email', 'whatsapp']
                    });
                    return { success: true, method: 'card' };
                } else {
                    throw new Error(`Charge failed with status: ${charge.status}`);
                }
            } catch (chargeErr: any) {
                logger.warn({ userId: user.id, error: chargeErr.message }, 'Paystack auto-charge failed');
            }
        }

        // --- Final Failure Handling ---
        const newRetryCount = repayment.retryCount + 1;
        const wasOverdue = repayment.status === 'overdue';
        // Only the overdue sweep marks a payment overdue (and adds the late fee, after the grace
        // period). Here it stays "failed" so the sweep picks it up.
        const newStatus = wasOverdue ? 'overdue' : Number(repayment.amountPaid ?? 0) > 0 ? 'partial' : 'failed';

        await prisma.repayment.update({
            where: { id: repayment.id },
            data: { status: newStatus as any, retryCount: newRetryCount }
        });

        const failure = { success: false, status: newStatus, amount, wallet: walletBalance, card: !!user.paystackAuthCode, bankDebit: mandates.length > 0 };

        // Already overdue: the customer was told when the fee was added; don't message every run.
        if (wasOverdue) return failure;

        if (opts.notify !== false) await enqueueNotification({
            userId: user.id,
            type: 'payment_failed',
            title: "We couldn't take your payment",
            message: `We couldn't collect ${naira(amount)} for your payment. It shows as a minus in your wallet. Top up, or check your bank account or card in the app, to avoid a late fee.`,
            channels: ['push', 'email', 'whatsapp', 'sms']
        });

        return { ...failure, notify: true };

    } catch (err: any) {
        // Paid another way a moment ago (e.g. a top-up paid it from the wallet): nothing to do.
        if (err.message === 'ALREADY_PAID') return { success: true, method: 'already_paid' };
        logger.error({ error: err.message, repaymentId: repayment.id }, 'Single repayment collection failed');
        throw err;
    }
}

const r2 = (n: number) => Math.round(n * 100) / 100;

type DebitResult = 'success' | 'processing' | 'failed';
type MandateRow = NonNullable<Awaited<ReturnType<typeof prisma.debitMandate.findFirst>>>;
type Log = Pick<typeof logger, 'info' | 'warn'>;

/** Paystack may still be talking to the bank: don't ask about a debit younger than this. */
const PAYSTACK_DEBIT_SETTLE_MS = 30 * 60_000;

/**
 * A Paystack bank debit from an earlier run is still pending here (charge.success never came):
 * ask Paystack. Settles it if it went through, marks it failed if it didn't.
 */
export async function checkPaystackDebit(
    txn: { id: string; providerRef: string | null; createdAt: Date; metadata: unknown },
    log: Log,
): Promise<'settled' | 'pending' | 'failed'> {
    if (!txn.providerRef || Date.now() - txn.createdAt.getTime() < PAYSTACK_DEBIT_SETTLE_MS) return 'pending';
    try {
        const d = await verifyDebit(txn.providerRef);
        const outcome = debitOutcome(d.status);
        if (outcome === 'success') {
            const r = await settleSuccessfulCharge({ reference: txn.providerRef, status: 'success', amount: Number(d.amount), channel: 'direct_debit' });
            log.info({ reference: txn.providerRef, result: r }, 'Pending Paystack debit had gone through: settled');
            return 'settled';
        }
        if (outcome === 'failed') {
            await prisma.paymentTransaction.update({
                where: { id: txn.id },
                data: { status: 'failed', metadata: { ...((txn.metadata as object) ?? {}), error: String(d.gateway_response || d.status).slice(0, 300) } },
            });
            return 'failed';
        }
    } catch (err: any) {
        // Paystack has no such transaction (our call never reached it): nothing was taken.
        if (err instanceof PaystackDebitError && (err.status === 400 || err.status === 404)) {
            await prisma.paymentTransaction.update({
                where: { id: txn.id },
                data: { status: 'failed', metadata: { ...((txn.metadata as object) ?? {}), error: `Not found at Paystack: ${err.message}`.slice(0, 300) } },
            });
            return 'failed';
        }
        log.warn({ error: err.message, reference: txn.providerRef }, 'Could not check a pending Paystack debit');
    }
    return 'pending';
}

/** Debit one Paystack mandate for a repayment: the amount due plus DandoEV's service charge. */
async function debitPaystackMandate(mandate: MandateRow, user: any, repayment: any, amount: number, log: Log): Promise<DebitResult> {
    if (!mandate.authorizationCode) return 'failed';
    const reference = monoPaymentReference(PAYSTACK_DEBIT_PREFIX);
    const serviceCharge = DIRECT_DEBIT_SERVICE_CHARGE;
    const total = amount + serviceCharge;
    const txn = await prisma.paymentTransaction.create({
        data: {
            userId: user.id,
            loanId: repayment.loanId,
            repaymentId: repayment.id,
            provider: 'paystack',
            providerRef: reference,
            amount: total,
            status: 'pending',
            // serviceCharge: settlement books it as DandoEV income; the rest pays the repayment.
            metadata: { purpose: 'loan_repayment', method: 'direct_debit', mandateId: mandate.id, installment: repayment.installmentNumber, serviceCharge },
        },
    });
    try {
        const debit = await chargeAuthorization({
            authorizationCode: mandate.authorizationCode,
            email: user.email,
            amountNaira: total,
            reference,
            metadata: { type: 'loan_repayment', repayment_id: repayment.id, mandate_id: mandate.id, service_charge: serviceCharge },
        });
        const outcome = debitOutcome(debit.status);
        if (outcome === 'success') {
            await settleSuccessfulCharge({ reference, status: 'success', amount: Number(debit.amount) || Math.round(total * 100), channel: 'direct_debit' });
            return 'success';
        }
        if (outcome === 'pending') {
            log.info({ reference, status: debit.status }, 'Paystack debit processing; waiting for charge.success');
            return 'processing';
        }
        throw new Error(debit.gateway_response || `Paystack debit ${debit.status}`);
    } catch (err: any) {
        // No answer from Paystack: the debit may still go through, so don't try another account
        // now. charge.success, or the next run's check, settles it.
        if (err instanceof PaystackDebitError && err.status === 502) {
            log.warn({ error: err.message, reference }, 'No answer from Paystack for a debit; treated as processing');
            return 'processing';
        }
        await prisma.paymentTransaction.update({ where: { id: txn.id }, data: { status: 'failed', metadata: { ...(txn.metadata as object), error: String(err.message).slice(0, 300) } } });
        log.warn({ error: err.message, mandateId: mandate.id }, 'Paystack direct debit failed; trying the next account or card');
        // The bank may have stopped this mandate: check, so staff and the rider hear about it.
        if (/authori[sz]ation|mandate|inactive|revoked|deactivated/i.test(err.message)) {
            await refreshMandate(mandate).catch(() => null);
        }
        return 'failed';
    }
}

/** Debit one Mono mandate for a repayment (amount at least MONO_MIN_DEBIT). */
async function debitMonoMandate(mandate: MandateRow, user: any, repayment: any, amount: number, log: Log): Promise<DebitResult> {
    if (!mandate.monoMandateId) return 'failed';
    const reference = monoPaymentReference('DDR');
    const txn = await prisma.paymentTransaction.create({
        data: {
            userId: user.id,
            loanId: repayment.loanId,
            repaymentId: repayment.id,
            provider: 'mono',
            providerRef: reference,
            amount,
            status: 'pending',
            metadata: { purpose: 'loan_repayment', mandateId: mandate.id, installment: repayment.installmentNumber },
        },
    });
    try {
        const debit = await debitMandate(mandate.monoMandateId, amount, reference, `DandoEV payment ${repayment.installmentNumber}`);
        if (debit.status === 'successful') {
            await settleSuccessfulCharge({ reference, status: 'success', amount: Math.round(amount * 100), channel: 'mono_direct_debit' });
            return 'success';
        }
        if (debit.status === 'processing' || !debit.status) {
            log.info({ reference }, 'Mono debit processing; waiting for webhook');
            return 'processing';
        }
        throw new Error(debit.message || `Mono debit ${debit.status}`);
    } catch (err: any) {
        await prisma.paymentTransaction.update({ where: { id: txn.id }, data: { status: 'failed', metadata: { ...(txn.metadata as object), error: String(err.message).slice(0, 300) } } });
        log.warn({ error: err.message, mandateId: mandate.id }, 'Mono direct debit failed; trying the next account or card');
        return 'failed';
    }
}
