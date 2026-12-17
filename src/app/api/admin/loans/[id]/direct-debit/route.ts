import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import { directDebitRequired, latestMandate, sendDirectDebitRequest } from '@/lib/direct-debit';
import { refreshMandate } from '@/lib/mandate-service';

const ROLES = ['super_admin', 'finance_admin', 'operations_admin'];

async function loanUser(id: string) {
  return prisma.loan.findUnique({ where: { id }, select: { userId: true } });
}

/** GET: the rider's direct debit (refreshed from Mono), whether it's required, and when a link last went out. */
export const GET = withRoles(ROLES, async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const loan = await loanUser(id);
  if (!loan) return NextResponse.json({ error: 'Application not found' }, { status: 404 });
  let m = await latestMandate(loan.userId);
  if (m && ['initiated', 'approved'].includes(m.status)) m = await refreshMandate(m).catch(() => m);
  const [required, sent] = await Promise.all([
    directDebitRequired(),
    prisma.systemConfig.findUnique({ where: { key: `direct_debit_link_sent:${loan.userId}` } }),
  ]);
  return NextResponse.json({
    required,
    linkSentAt: sent?.value ?? null,
    mandate: m ? { status: m.status, readyToDebit: m.readyToDebit, bankName: m.bankName, accountLast4: m.accountLast4, createdAt: m.createdAt, message: m.message } : null,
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
