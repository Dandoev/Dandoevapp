import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, getClientIp, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { evaluateAffordability } from '@/lib/credit-check';

/** Marks a bank check that staff reviewed themselves (Mono could not assess it). */
const MANUAL_REVIEW_PREFIX = 'Reviewed manually';

const bodySchema = z.object({
  canAfford: z.boolean(),
  /** What staff judge is paid into the account per month (naira), from the Mono statement. */
  monthlyIncome: z.number().nonnegative().max(1_000_000_000).optional(),
  note: z.string().trim().min(5, 'Say briefly what you checked (it goes on the application and in the audit log).').max(500),
});

/**
 * POST /api/admin/credit-checks/:id/manual { canAfford, monthlyIncome?, note }
 * When Mono can't assess an account (e.g. it is held in a company's name), staff review
 * the statement themselves and record the verdict here. It counts like Mono's verdict.
 */
export const POST = withRoles(['super_admin', 'finance_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the form.' }, { status: 400 });
  const { canAfford, monthlyIncome, note } = parsed.data;

  const check = await prisma.creditCheck.findUnique({ where: { id }, select: { id: true, status: true, loanId: true, monoAccountId: true, loan: { select: { status: true } } } });
  if (!check) return NextResponse.json({ error: 'Bank check not found.' }, { status: 404 });
  if (!['pending', 'under_review'].includes(check.loan.status)) return NextResponse.json({ error: 'This application has already been decided.' }, { status: 409 });
  if (check.status === 'completed') return NextResponse.json({ error: 'Mono has already assessed this account.' }, { status: 409 });
  if (check.status === 'link_started') return NextResponse.json({ error: 'The customer has not finished linking this account.' }, { status: 409 });

  const reviewer = await prisma.user.findUnique({ where: { id: ctx.user.sub }, select: { firstName: true, lastName: true } });
  const by = `${reviewer?.firstName ?? ''} ${reviewer?.lastName ?? ''}`.trim() || 'staff';
  const message = `${MANUAL_REVIEW_PREFIX} by ${by}: ${note}`;

  await prisma.creditCheck.update({
    where: { id },
    data: {
      status: 'completed', canAfford, bureauCheck: false, message, completedAt: new Date(),
      ...(monthlyIncome != null ? { monthlyInflowKobo: BigInt(Math.round(monthlyIncome * 100)) } : {}),
    },
  });
  await prisma.auditLog.create({
    data: {
      userId: ctx.user.sub, action: 'credit_check_manual_review', resource: 'credit_check', resourceId: id, ipAddress: getClientIp(req),
      details: `${canAfford ? 'Can afford' : 'Cannot afford'}${monthlyIncome != null ? `; income ₦${monthlyIncome.toLocaleString('en-NG')}/month` : ''}. ${note}`,
    },
  });
  // Same as when Mono answers: the application's affordability badge (and, if no account
  // can afford it, the request for another account) follows from this verdict.
  await evaluateAffordability(check.loanId).catch((e) => logger.warn({ error: e.message }, 'Affordability update failed'));
  logger.info({ checkId: id, loanId: check.loanId, canAfford }, 'Bank check reviewed manually');
  return NextResponse.json({ success: true, message: 'Saved. The application now shows your review.' });
});
