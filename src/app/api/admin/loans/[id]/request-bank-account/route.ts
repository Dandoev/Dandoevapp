import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { CreditCheckError, requestAnotherAccount } from '@/lib/credit-check';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/**
 * POST /api/admin/loans/[id]/request-bank-account
 * Asks the customer to connect another bank account for this application
 * (e.g. Mono couldn't read the first one, or staff want stronger evidence).
 */
export const POST = withRoles(['super_admin', 'finance_admin', 'compliance_officer'], async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  try {
    await requestAnotherAccount(id, ctx.user.sub);
    await prisma.auditLog.create({
      data: {
        userId: ctx.user.sub,
        action: 'affordability_more_evidence_requested',
        resource: 'loan',
        resourceId: id,
        details: 'Asked the customer to connect another bank account.',
      },
    });
    return NextResponse.json({ success: true, message: 'The customer has been asked to connect another bank account.' });
  } catch (error: any) {
    if (error instanceof CreditCheckError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    logger.error({ error: error.message, loanId: id }, 'Could not ask for another bank account');
    return NextResponse.json({ error: 'Could not send the request.' }, { status: 500 });
  }
});
