// Keeps our DebitMandate rows in step with Mono and Paystack (webhooks and manual refresh).
import prisma from './prisma';
import logger from './logger';
import { getMandate, mandateStatusFrom, type MonoMandate } from './mono-direct-debit';
import {
  customerMandates, paystackMandateStatus, PaystackDebitError, verifyAuthorization,
  type PaystackAuthorizationStatus, type PaystackMandateAuthorization,
} from './paystack-direct-debit';
import { enqueueNotification } from './queue';

type Row = NonNullable<Awaited<ReturnType<typeof prisma.debitMandate.findFirst>>>;

/** Apply a Mono mandate object (from a webhook or GET). Returns the updated row. */
export async function applyMandateUpdate(row: Row, m: MonoMandate, event?: string): Promise<Row> {
  return applyChange(row, {
    status: mandateStatusFrom(m, event),
    monoMandateId: row.monoMandateId ?? m.id ?? null,
    bankName: m.bank ?? null,
    accountNumber: m.account_number ?? null,
    message: m.message ?? null,
  });
}

/**
 * Apply what Paystack says about a mandate (webhook, verify, or the customer's mandate list).
 * `status` is our status (paystackMandateStatus), null when Paystack doesn't say.
 */
export async function applyPaystackUpdate(row: Row, p: { status: string | null; authorizationCode?: string | null; bank?: string | null; accountNumber?: string | null }): Promise<Row> {
  const code = row.authorizationCode ?? p.authorizationCode ?? null;
  // The same authorisation already belongs to another of our rows (e.g. the customer approved
  // the same account twice): keep it on that one.
  if (code && !row.authorizationCode) {
    const other = await prisma.debitMandate.findFirst({ where: { authorizationCode: code, id: { not: row.id } }, select: { id: true } });
    if (other) {
      return applyChange(row, { status: 'failed', message: 'This bank account already has a direct debit.' });
    }
  }
  return applyChange(row, { status: p.status, authorizationCode: code, bankName: p.bank ?? null, accountNumber: p.accountNumber ?? null });
}

async function applyChange(row: Row, c: {
  status: string | null; monoMandateId?: string | null; authorizationCode?: string | null;
  bankName?: string | null; accountNumber?: string | null; message?: string | null;
}): Promise<Row> {
  const status = c.status ?? row.status;
  // Never move a finished mandate back to an earlier state.
  const final = ['rejected', 'cancelled', 'expired', 'failed'];
  const next = final.includes(row.status) ? row.status : row.status === 'ready' && status !== 'ready' && !final.includes(status) ? 'ready' : status;
  const updated = await prisma.debitMandate.update({
    where: { id: row.id },
    data: {
      status: next,
      readyToDebit: next === 'ready',
      ...(c.monoMandateId !== undefined ? { monoMandateId: c.monoMandateId } : {}),
      ...(c.authorizationCode !== undefined ? { authorizationCode: c.authorizationCode } : {}),
      bankName: c.bankName ?? row.bankName,
      accountLast4: c.accountNumber ? c.accountNumber.slice(-4) : row.accountLast4,
      message: c.message?.slice(0, 300) ?? row.message,
    },
  });

  if (updated.status !== row.status) {
    logger.info({ mandateId: row.id, from: row.status, to: updated.status }, 'Mandate status changed');
    const notice =
      updated.status === 'ready' ? { title: 'Direct debit is set up', message: `Your repayments will now be collected from ${updated.bankName ? `your ${updated.bankName}${updated.accountLast4 ? ` account ••${updated.accountLast4}` : ' account'}` : 'your bank account'} when they are due.` }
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
  const [user, loan, othersWorking] = await Promise.all([
    prisma.user.findUnique({ where: { id: m.userId }, select: { firstName: true, lastName: true, phone: true } }),
    prisma.loan.findFirst({ where: { userId: m.userId, status: { in: ['active', 'approved', 'defaulted'] } }, select: { id: true, status: true } }),
    // Their other bank accounts with a direct debit still working.
    prisma.debitMandate.count({ where: { userId: m.userId, id: { not: m.id }, status: { in: ['approved', 'ready'] }, endDate: { gte: new Date() } } }),
  ]);
  const name = [user?.firstName, user?.lastName].filter(Boolean).join(' ') || 'A customer';
  const bank = m.bankName ? `${m.bankName}${m.accountLast4 ? ` ••${m.accountLast4}` : ''}` : 'their bank';
  const how = m.status === 'cancelled' ? 'was cancelled (usually by the customer, through their bank)' : m.status === 'expired' ? 'has expired' : 'was stopped by the bank';
  const planNote = loan && othersWorking > 0
    ? ` Their direct debit on ${othersWorking === 1 ? 'another account is' : `${othersWorking} other accounts are`} still working, so payments carry on from ${othersWorking === 1 ? 'it' : 'those'}.`
    : loan ? ` They have a plan ${loan.status === 'defaulted' ? 'in default' : 'running'}, so payments will now come only from their wallet (or card), and missed ones go overdue.` : '';

  await prisma.auditLog.create({
    data: { userId: m.userId, action: 'direct_debit_cancelled', resource: 'loan', resourceId: loan?.id ?? m.loanId ?? m.id,
      details: `Direct debit on ${bank} ${how}.${planNote}` },
  }).catch(() => null);

  const { alertFinance } = await import('./paystack-balance');
  await alertFinance('direct_debit_cancelled', `${name}'s direct debit ${m.status === 'cancelled' ? 'was cancelled' : 'has ended'}`,
    `${name}${user?.phone ? ` (${user.phone})` : ''}: the direct debit on ${bank} ${how}.${planNote}${loan && !othersWorking ? " We've sent them the link to set it up again." : ''} See Admin → Bank accounts.`, 'bank-accounts');

  // Only riders with a plan still to pay are asked to set it up again.
  if (loan && !othersWorking) {
    const { sendDirectDebitRequest } = await import('./direct-debit');
    await sendDirectDebitRequest(m.userId, 'cancelled', 0);
  }
}

/** Ask the provider for the latest state of a mandate. */
export async function refreshMandate(row: Row): Promise<Row> {
  if (row.provider === 'paystack') return refreshPaystackMandate(row);
  if (!row.monoMandateId) return row;
  return applyMandateUpdate(row, await getMandate(row.monoMandateId));
}

async function refreshPaystackMandate(row: Row): Promise<Row> {
  if (['failed', 'cancelled'].includes(row.status)) return row;
  let auth: PaystackAuthorizationStatus | null = null;
  try {
    auth = await verifyAuthorization(row.reference);
  } catch (error) {
    // 404 until the customer has done anything on Paystack's page.
    if (!(error instanceof PaystackDebitError && error.status === 404)) throw error;
  }
  const code = row.authorizationCode ?? auth?.authorization_code ?? null;
  // The mandate list says whether it is pending, active or revoked, and which account it covers.
  let listed: PaystackMandateAuthorization | undefined;
  const customer = auth?.customer?.code
    ?? (await prisma.user.findUnique({ where: { id: row.userId }, select: { paystackCustomerCode: true } }))?.paystackCustomerCode;
  if (code && customer) {
    listed = (await customerMandates(customer).catch(() => [] as PaystackMandateAuthorization[])).find((x) => x.authorization_code === code);
  }
  return applyPaystackUpdate(row, {
    status: paystackMandateStatus({ mandateStatus: listed?.status, active: auth?.active, hasAuthorization: Boolean(code), setupStatus: auth?.status }),
    authorizationCode: code,
    bank: listed?.bank_name ?? auth?.bank ?? null,
    accountNumber: listed?.account_number ?? null,
  });
}

/** Refresh every mandate of the customer that is still waiting on them or the bank. */
export async function refreshOpenMandates(userId: string): Promise<void> {
  const open = await prisma.debitMandate.findMany({ where: { userId, status: { in: ['initiated', 'approved'] } }, take: 5 });
  for (const m of open) await refreshMandate(m).catch((e) => logger.warn({ error: (e as Error).message, mandateId: m.id }, 'Mandate refresh failed'));
}

/** Public fields for the customer. */
export function mandateView(row: Row | null) {
  if (!row) return null;
  const open = row.status === 'initiated' && Date.now() - row.createdAt.getTime() < 6 * 3600_000;
  return {
    id: row.id,
    provider: row.provider,
    status: row.status,
    readyToDebit: row.readyToDebit,
    bankName: row.bankName,
    accountLast4: row.accountLast4,
    amountLimit: Number(row.amountLimit),
    endDate: row.endDate.toISOString(),
    url: open ? row.monoUrl : null,
  };
}
