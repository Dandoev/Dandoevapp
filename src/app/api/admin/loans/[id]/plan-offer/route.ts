import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, withValidation, type ApiContext } from '@/lib/api-handler';
import { PlanChangeError, offerPlan, readOffer, withdrawOffer } from '@/lib/plan-change';
import { recommendPlans } from '@/lib/plan-recommendation';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const ROLES = ['super_admin', 'finance_admin', 'compliance_officer'];

const offerSchema = z.object({
  tenure: z.number().int().min(1).max(36),
  /** Flat, per month. Leave out to keep the application's rate. */
  interestRate: z.number().min(0).max(20).optional(),
  note: z.string().max(500).optional(),
});

/** GET: the system's suggestions for this application, and any plan staff have offered. */
export const GET = withRoles(ROLES, async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const loan = await prisma.loan.findUnique({ where: { id }, select: { planOffer: true, planChanges: true, planChangedAt: true } });
  if (!loan) return NextResponse.json({ error: 'Loan not found' }, { status: 404 });
  const recommendations = await recommendPlans(id).catch((error) => {
    logger.warn({ loanId: id, error: error.message }, 'Plan suggestions failed');
    return null;
  });
  return NextResponse.json({
    success: true,
    data: { offer: readOffer(loan.planOffer), planChanges: loan.planChanges, planChangedAt: loan.planChangedAt, recommendations },
  });
});

/** POST: offer the customer a plan. They accept it in the app; staff then decide as usual. */
export const POST = withRoles(
  ROLES,
  withValidation(offerSchema, async (_req: NextRequest, ctx: ApiContext & { validatedBody: z.infer<typeof offerSchema> }) => {
    const { id } = await ctx.params;
    try {
      const offer = await offerPlan(id, ctx.user.sub, ctx.validatedBody);
      return NextResponse.json({ success: true, data: offer, message: 'Plan offered. The customer has been notified.' });
    } catch (error: any) {
      if (error instanceof PlanChangeError) return NextResponse.json({ error: error.message }, { status: error.status });
      logger.error({ error: error.message, loanId: id }, 'Plan offer failed');
      return NextResponse.json({ error: 'Could not offer the plan.' }, { status: 500 });
    }
  })
);

/** DELETE: withdraw the offer. */
export const DELETE = withRoles(ROLES, async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  try {
    await withdrawOffer(id, ctx.user.sub);
    return NextResponse.json({ success: true, message: 'Offer withdrawn.' });
  } catch (error: any) {
    if (error instanceof PlanChangeError) return NextResponse.json({ error: error.message }, { status: error.status });
    return NextResponse.json({ error: 'Could not withdraw the offer.' }, { status: 500 });
  }
});
