import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, withValidation, type ApiContext } from '@/lib/api-handler';
import { getLoanTerms, loanTermsSchema, saveLoanTerms } from '@/lib/loan-settings';
import { frequencyOf } from '@/lib/loan-terms';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

type Context = ApiContext & { validatedBody: z.infer<typeof loanTermsSchema> };

/** GET /api/admin/loan-settings — current terms (staff). */
export const GET = withRoles(['super_admin', 'finance_admin', 'operations_admin'], async () => {
  return NextResponse.json({ success: true, data: await getLoanTerms() });
});

/**
 * PUT /api/admin/loan-settings — change the terms for NEW applications.
 * Loans already applied for keep the terms they were given.
 */
export const PUT = withRoles(
  ['super_admin', 'finance_admin'],
  withValidation(loanTermsSchema, async (_req: NextRequest, ctx: Context) => {
    try {
      const before = await getLoanTerms();
      const saved = await saveLoanTerms(ctx.validatedBody, ctx.user.sub);

      const changes = (Object.keys(saved) as (keyof typeof saved)[])
        .filter((k) => JSON.stringify(saved[k]) !== JSON.stringify(before[k]))
        .map((k) => `${k}: ${JSON.stringify(before[k])} → ${JSON.stringify(saved[k])}`);
      await prisma.auditLog.create({
        data: {
          userId: ctx.user.sub,
          action: 'loan_settings_updated',
          resource: 'loan_settings',
          resourceId: 'default',
          details: changes.length ? `Loan settings changed (payments ${frequencyOf(saved.repaymentIntervalDays).label.toLowerCase()}): ${changes.join('; ')}` : 'Loan settings saved (no changes).',
        },
      });

      return NextResponse.json({ success: true, data: saved });
    } catch (error: any) {
      logger.error({ error: error.message, requestId: ctx.requestId }, 'Failed to save loan settings');
      return NextResponse.json({ error: 'Could not save the loan settings' }, { status: 500 });
    }
  })
);
