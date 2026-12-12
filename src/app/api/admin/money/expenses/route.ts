import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import prisma from '@/lib/prisma';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { recordExpense } from '@/lib/admin-money';
import { EXPENSE_CATEGORIES } from '@/lib/expense-categories';

const schema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose the date'),
  category: z.enum(EXPENSE_CATEGORIES, { message: 'Choose a category' }),
  amount: z.coerce.number().positive('Enter the amount').max(1_000_000_000, 'That amount is too large'),
  description: z.string().trim().min(2, 'Say what it was for').max(300),
  paidTo: z.string().trim().max(120).optional().nullable(),
});

/** POST /api/admin/money/expenses: record money the business spent. */
export const POST = withRoles(['super_admin', 'finance_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the expense' }, { status: 400 });
  const me = await prisma.user.findUnique({ where: { id: ctx.user.sub }, select: { firstName: true, lastName: true, email: true } });
  const name = `${me?.firstName ?? ''} ${me?.lastName ?? ''}`.trim() || me?.email || 'Staff';
  const reference = await recordExpense({ ...parsed.data, amount: Math.round(parsed.data.amount * 100) / 100 }, { id: ctx.user.sub, name });
  return NextResponse.json({ success: true, data: { reference } });
});
