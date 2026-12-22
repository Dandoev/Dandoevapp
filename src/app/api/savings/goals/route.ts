import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { bikePlanSavings, goalsFor, savingsOptions, SavingsGoalError, startGoal, switchGoalToBank } from '@/lib/savings-goals';
import { directDebitAvailable, isWorkingMandate, userMandates } from '@/lib/direct-debit';
import logger from '@/lib/logger';

/**
 * GET /api/savings/goals — the customer's savings plans, the options to start one, whether
 * direct debit can be used (and whether a bank account is linked), and `bikePlanSavings`: the
 * savings plan chosen with their bike plan, which locks out starting another.
 */
export const GET = withAuth(async (_req: NextRequest, ctx: ApiContext) => {
  const [goals, options, bankAvailable, mandates, bikePlan] = await Promise.all([
    goalsFor(ctx.user.sub), savingsOptions(), directDebitAvailable(), userMandates(ctx.user.sub), bikePlanSavings(ctx.user.sub),
  ]);
  return NextResponse.json({
    success: true,
    data: { goals, options, bank: { available: bankAvailable, linked: mandates.some(isWorkingMandate) }, bikePlanSavings: bikePlan },
  });
});

const startSchema = z.object({
  frequency: z.enum(['daily', 'weekly', 'monthly', 'custom']),
  amount: z.number().positive().max(10_000_000),
  intervalDays: z.number().int().min(1).max(90).optional(),
  releaseDate: z.string().min(8),
  // Where the money comes from. Older app versions don't send it: the wallet, as before.
  source: z.enum(['bank', 'wallet']).optional(),
});

/** POST /api/savings/goals — start a savings plan (the first saving is taken now). */
export const POST = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const limited = await checkRateLimit(`savings-goal:${ctx.user.sub}`, { maxRequests: 10, windowSeconds: 3600 });
  if (!limited.allowed) return rateLimitResponse(limited);
  const parsed = startSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the details.' }, { status: 400 });
  try {
    const goal = await startGoal(ctx.user.sub, parsed.data);
    return NextResponse.json({ success: true, data: goal });
  } catch (e) {
    if (e instanceof SavingsGoalError) return NextResponse.json({ error: e.message, code: e.status === 412 ? 'needs_bank' : undefined }, { status: e.status });
    logger.error({ error: (e as Error).message, userId: ctx.user.sub }, 'Starting a savings plan failed');
    return NextResponse.json({ error: 'Could not start the savings plan. Please try again.' }, { status: 500 });
  }
});

const switchSchema = z.object({ goalId: z.string().min(1), source: z.literal('bank') });

/**
 * PATCH /api/savings/goals { goalId, source: 'bank' } — a plan paid from the wallet moves to
 * direct debit from the bank. Nothing else about a plan can change once it has started: it is
 * locked until its release date, and it can't be stopped.
 */
export const PATCH = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const parsed = switchSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Only the way a plan is paid can change, to your bank.' }, { status: 400 });
  try {
    const goal = await switchGoalToBank(ctx.user.sub, parsed.data.goalId);
    return NextResponse.json({ success: true, data: goal });
  } catch (e) {
    if (e instanceof SavingsGoalError) return NextResponse.json({ error: e.message, code: e.status === 412 ? 'needs_bank' : undefined }, { status: e.status });
    logger.error({ error: (e as Error).message, userId: ctx.user.sub }, 'Switching a savings plan to the bank failed');
    return NextResponse.json({ error: 'Could not change it. Please try again.' }, { status: 500 });
  }
});
