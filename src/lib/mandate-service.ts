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
  }
  return updated;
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
