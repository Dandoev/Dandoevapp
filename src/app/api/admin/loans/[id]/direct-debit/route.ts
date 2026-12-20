import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import { directDebitRequired, isWorkingMandate, pickMainMandate, sendDirectDebitRequest, userMandates } from '@/lib/direct-debit';
import { refreshOpenMandates } from '@/lib/mandate-service';

const ROLES = ['super_admin', 'finance_admin', 'operations_admin'];

async function loanUser(id: string) {
  return prisma.loan.findUnique({ where: { id }, select: { userId: true } });
}

/** GET: the rider's direct debits (refreshed from Mono / Paystack), whether it's required, and when a link last went out. */
export const GET = withRoles(ROLES, async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const loan = await loanUser(id);
  if (!loan) return NextResponse.json({ error: 'Application not found' }, { status: 404 });
  await refreshOpenMandates(loan.userId).catch(() => null);
  const rows = await userMandates(loan.userId);
  const m = pickMainMandate(rows);
  const [required, sent] = await Promise.all([
    directDebitRequired(),
    prisma.systemConfig.findUnique({ where: { key: `direct_debit_link_sent:${loan.userId}` } }),
  ]);
  return NextResponse.json({
    required,
    linkSentAt: sent?.value ?? null,
    mandate: m ? { provider: m.provider, status: m.status, readyToDebit: m.readyToDebit, bankName: m.bankName, accountLast4: m.accountLast4, createdAt: m.createdAt, message: m.message } : null,
    // Every bank account with a working direct debit (a rider can have several).
    accounts: rows.filter(isWorkingMandate).map((a) => ({ provider: a.provider, status: a.status, readyToDebit: a.readyToDebit, bankName: a.bankName, accountLast4: a.accountLast4, createdAt: a.createdAt })),
  });
});

/** POST: text, push and email the rider the link to approve their direct debit. */
export const POST = withRoles(ROLES, async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const loan = await loanUser(id);
  if (!loan) return NextResponse.json({ error: 'Application not found' }, { status: 404 });
  const sent = await sendDirectDebitRequest(loan.userId, 'staff');
  await prisma.auditLog.create({
    data: { userId: ctx.user.sub, action: 'direct_debit_link_sent', resource: 'loan', resourceId: id,
      details: sent ? 'Staff sent the rider the direct-debit link (SMS, push, email).' : 'Staff tried to send the direct-debit link; the rider already has one.' },
  }).catch(() => null);
  return NextResponse.json({ success: true, sent, message: sent ? 'Link sent to the rider by SMS, push and email.' : 'The rider has already approved a direct debit.' });
});
