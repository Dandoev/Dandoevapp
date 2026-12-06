import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { PlanChangeError, switchPlan } from '@/lib/plan-change';
import logger from '@/lib/logger';

const schema = z.union([
  z.object({ tenure: z.number().int().min(1).max(36) }),
  z.object({ acceptOffer: z.literal(true) }),
]);

/**
 * POST /api/loans/[id]/plan
 * The customer moves their application to a suggested plan length ({ tenure }) or accepts
 * the plan staff offered ({ acceptOffer: true }). The application stays under review.
 */
export const POST = withAuth(
  withValidation(schema, async (_req: NextRequest, ctx: ApiContext & { validatedBody: z.infer<typeof schema> }) => {
    const { id } = await ctx.params;
    try {
      const plan = await switchPlan(id, ctx.user.sub, ctx.validatedBody);
      return NextResponse.json({ success: true, data: plan, message: "Plan updated. We'll check it and let you know." });
    } catch (error: any) {
      if (error instanceof PlanChangeError) return NextResponse.json({ error: error.message }, { status: error.status });
      logger.error({ error: error.message, loanId: id }, 'Plan change failed');
      return NextResponse.json({ error: 'Could not change your plan. Please try again.' }, { status: 500 });
    }
  })
);
