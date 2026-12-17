import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { goalsFor, savingsOptions, SavingsGoalError, startGoal, stopGoal } from '@/lib/savings-goals';
import logger from '@/lib/logger';

/** GET /api/savings/goals — the customer's savings plans, and the options to start one. */
export const GET = withAuth(async (_req: NextRequest, ctx: ApiContext) => {
  const [goals, options] = await Promise.all([goalsFor(ctx.user.sub), savingsOptions()]);
  return NextResponse.json({ success: true, data: { goals, options } });
});

const startSchema = z.object({
  frequency: z.enum(['daily', 'weekly', 'monthly', 'custom']),
  amount: z.number().positive().max(10_000_000),
  intervalDays: z.number().int().min(1).max(90).optional(),
  releaseDate: z.string().min(8),
});

/** POST /api/savings/goals — start a savings plan (the first saving is taken from the wallet now). */
export const POST = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const limited = await checkRateLimit(`savings-goal:${ctx.user.sub}`, { maxRequests: 10, windowSeconds: 3600 });
  if (!limited.allowed) return rateLimitResponse(limited);
  const parsed = startSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the details.' }, { status: 400 });
  try {
    const goal = await startGoal(ctx.user.sub, parsed.data);
    return NextResponse.json({ success: true, data: goal });
  } catch (e) {
    if (e instanceof SavingsGoalError) return NextResponse.json({ error: e.message }, { status: e.status });
    logger.error({ error: (e as Error).message, userId: ctx.user.sub }, 'Starting a savings plan failed');
    return NextResponse.json({ error: 'Could not start the savings plan. Please try again.' }, { status: 500 });
  }
});

/** PATCH /api/savings/goals { id, action: 'stop' } — no more savings; what's saved stays until the release date. */
export const PATCH = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const body = await req.json().catch(() => null) as { id?: string; action?: string } | null;
  if (!body?.id || body.action !== 'stop') return NextResponse.json({ error: 'id and action "stop" are needed' }, { status: 400 });
  try {
    await stopGoal(ctx.user.sub, body.id);
    return NextResponse.json({ success: true, message: 'Stopped. What you saved stays locked until the release date, with its interest.' });
  } catch (e) {
    if (e instanceof SavingsGoalError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
});
