// Keeps our DebitMandate rows in step with Mono (webhooks and manual refresh).
import prisma from './prisma';
import logger from './logger';
import { getMandate, mandateStatusFrom, type MonoMandate } from './mono-direct-debit';
import { enqueueNotification } from './queue';

type Row = NonNullable<Awaited<ReturnType<typeof prisma.debitMandate.findFirst>>>;

/** Apply a Mono mandate object (from a webhook or GET). Returns the updated row. */
export async function applyMandateUpdate(row: Row, m: MonoMandate, event?: string): Promise<Row> {
  const status = mandateStatusFrom(m, event) ?? row.status;
  // Never move a finished mandate back to an earlier state.
  const final = ['rejected', 'cancelled', 'expired'];
  const next = final.includes(row.status) ? row.status : row.status === 'ready' && status !== 'ready' && !final.includes(status) ? 'ready' : status;
  const updated = await prisma.debitMandate.update({
    where: { id: row.id },
    data: {
      status: next,
      readyToDebit: next === 'ready',
      monoMandateId: row.monoMandateId ?? m.id ?? null,
      bankName: m.bank ?? row.bankName,
      accountLast4: m.account_number ? m.account_number.slice(-4) : row.accountLast4,
      message: m.message?.slice(0, 300) ?? row.message,
    },
  });

  if (updated.status !== row.status) {
    logger.info({ mandateId: row.id, from: row.status, to: updated.status }, 'Mandate status changed');
    const notice =
      updated.status === 'ready' ? { title: 'Direct debit is set up', message: 'Your repayments will now be collected from your bank account when they are due.' }
      : updated.status === 'rejected' ? { title: 'Direct debit was not approved', message: 'Your bank did not approve the direct debit. Please try again from the app.' }
      : updated.status === 'expired' ? { title: 'Direct debit set-up expired', message: 'The direct debit was not authorised in time. Please start it again from the app.' }
      : null;
    if (notice) await enqueueNotification({ userId: row.userId, type: 'direct_debit', ...notice, channels: ['push', 'email'] }).catch(() => null);

    // A working direct debit has ended (the customer cancelled it at their bank, or the bank
    // stopped it): tell the admins and send the customer the link to set it up again.
    const wasWorking = ['approved', 'ready'].includes(row.status);
    if (wasWorking && ['cancelled', 'rejected', 'expired'].includes(updated.status)) {
      await onDirectDebitEnded(updated).catch((e) => logger.warn({ error: (e as Error).message, mandateId: row.id }, 'Direct-debit ended alert failed'));
    }
  }
  return updated;
}

async function onDirectDebitEnded(m: Row) {
  const [user, loan] = await Promise.all([
    prisma.user.findUnique({ where: { id: m.userId }, select: { firstName: true, lastName: true, phone: true } }),
    prisma.loan.findFirst({ where: { userId: m.userId, status: { in: ['active', 'approved', 'defaulted'] } }, select: { id: true, status: true } }),
  ]);
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ') || 'A customer';
  const bank = m.bankName ? `${m.bankName}${m.accountLast4 ? ` ••${m.accountLast4}` : ''}` : 'their bank';
  const how = m.status === 'cancelled' ? 'was cancelled (usually by the customer, through their bank)' : m.status === 'expired' ? 'has expired' : 'was stopped by the bank';
  const planNote = loan ? ` They have a plan ${loan.status === 'defaulted' ? 'in default' : 'running'}, so payments will now come only from their wallet (or card), and missed ones go overdue.` : '';

  await prisma.auditLog.create({
    data: { userId: m.userId, action: 'direct_debit_cancelled', resource: 'loan', resourceId: loan?.id ?? m.loanId ?? m.id,
      details: `Direct debit on ${bank} ${how}.${planNote}` },
  }).catch(() => null);

  const { alertFinance } = await import('./paystack-balance');
  await alertFinance('direct_debit_cancelled', `${name}'s direct debit ${m.status === 'cancelled' ? 'was cancelled' : 'has ended'}`,
    `${name}${user?.phone ? ` (${user.phone})` : ''}: the direct debit on ${bank} ${how}.${planNote} We've sent them the link to set it up again. See Admin → Bank accounts.`, 'bank-accounts');

  // Only riders with a plan still to pay are asked to set it up again.
  if (loan) {
    const { sendDirectDebitRequest } = await import('./direct-debit');
    await sendDirectDebitRequest(m.userId, 'cancelled', 0);
  }
}

/** Ask Mono for the latest state of a mandate we know the id of. */
export async function refreshMandate(row: Row): Promise<Row> {
  if (!row.monoMandateId) return row;
  return applyMandateUpdate(row, await getMandate(row.monoMandateId));
}

/** Public fields for the customer. */
export function mandateView(row: Row | null) {
  if (!row) return null;
  const open = row.status === 'initiated' && Date.now() - row.createdAt.getTime() < 6 * 3600_000;
  return {
    id: row.id,
    status: row.status,
    readyToDebit: row.readyToDebit,
    bankName: row.bankName,
    accountLast4: row.accountLast4,
    amountLimit: Number(row.amountLimit),
    endDate: row.endDate.toISOString(),
    url: open ? row.monoUrl : null,
  };
}
