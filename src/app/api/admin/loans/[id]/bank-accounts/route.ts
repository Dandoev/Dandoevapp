import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { getMonoAccountSummary } from '@/lib/mono';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/**
 * GET /api/admin/loans/:id/bank-accounts
 * The bank accounts the applicant linked with Mono, with the balance Mono last read
 * (the same figure as in the Mono dashboard).
 */
export const GET = withRoles(['super_admin', 'finance_admin', 'compliance_officer', 'operations_admin'], async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const loan = await prisma.loan.findUnique({
    where: { id },
    select: { user: { select: { monoAccountId: true } }, creditChecks: { where: { monoAccountId: { not: null } }, select: { monoAccountId: true } } },
  });
  if (!loan) return NextResponse.json({ error: 'Application not found' }, { status: 404 });

  const ids = [...new Set([...loan.creditChecks.map((c) => c.monoAccountId!), loan.user.monoAccountId].filter(Boolean) as string[])];
  const accounts = await Promise.all(ids.map(async (accountId) => {
    try {
      return { ok: true as const, ...(await getMonoAccountSummary(accountId)) };
    } catch (error) {
      logger.warn({ error: (error as Error).message, loanId: id }, 'Mono account summary failed');
      return { ok: false as const, error: 'Mono could not return this account right now.' };
    }
  }));
  return NextResponse.json({ success: true, data: { accounts, checkedAt: new Date().toISOString() } });
});
