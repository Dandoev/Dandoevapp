import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { CreditCheckError, rerunCreditCheck } from '@/lib/credit-check';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/**
 * POST /api/admin/credit-checks/[id]/rerun { bureau?: boolean }
 * Asks Mono to assess the same linked account again (billed by Mono each time).
 */
export const POST = withRoles(['super_admin', 'finance_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const body = await req.json().catch(() => ({}));
  try {
    await rerunCreditCheck(id, { bureau: body?.bureau !== false });
    await prisma.auditLog.create({
      data: { userId: ctx.user.sub, action: 'credit_check_rerun', resource: 'credit_check', resourceId: id, details: `Bureau check: ${body?.bureau !== false}` },
    });
    return NextResponse.json({ success: true, message: 'Sent to Mono. The result usually arrives within a few minutes.' });
  } catch (error: any) {
    if (error instanceof CreditCheckError) return NextResponse.json({ error: error.message }, { status: error.status });
    logger.error({ error: error.message, id }, 'Credit check rerun failed');
    return NextResponse.json({ error: 'Could not rerun the check.' }, { status: 500 });
  }
});
