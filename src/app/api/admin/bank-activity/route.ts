import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const person = { select: { id: true, firstName: true, lastName: true, phone: true } } as const;

/**
 * GET /api/admin/bank-activity
 * Every direct-debit set-up and bank-connection attempt, finished or not, with the provider's (Mono or Paystack) reason
 * when it failed, so staff can see what customers tried (not only the accounts that connected).
 */
export const GET = withRoles(['super_admin', 'finance_admin', 'operations_admin'], async (_req: NextRequest, ctx: ApiContext) => {
  try {
    const [mandates, checks] = await Promise.all([
      prisma.debitMandate.findMany({
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: { id: true, provider: true, status: true, readyToDebit: true, bankName: true, accountLast4: true, amountLimit: true, message: true, createdAt: true, updatedAt: true, loanId: true, user: person },
      }),
      prisma.creditCheck.findMany({
        orderBy: { createdAt: 'desc' },
        take: 100,
        select: { id: true, status: true, monoAccountId: true, message: true, createdAt: true, loanId: true, user: person },
      }),
    ]);
    const name = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`.trim();
    return NextResponse.json({
      success: true,
      data: {
        mandates: mandates.map((m) => ({
          id: m.id, provider: m.provider, status: m.status, readyToDebit: m.readyToDebit, bankName: m.bankName, accountLast4: m.accountLast4,
          amountLimit: Number(m.amountLimit), message: m.message, createdAt: m.createdAt, updatedAt: m.updatedAt, loanId: m.loanId,
          customer: { id: m.user.id, name: name(m.user), phone: m.user.phone },
        })),
        checks: checks.map((c) => ({
          id: c.id, status: c.status, account: c.monoAccountId ? `••${String(c.monoAccountId).slice(-6)}` : null,
          message: c.message, createdAt: c.createdAt, loanId: c.loanId,
          customer: { id: c.user.id, name: name(c.user), phone: c.user.phone },
        })),
      },
    });
  } catch (error) {
    logger.error({ error: (error as Error).message, requestId: ctx.requestId }, 'Listing bank activity failed');
    return NextResponse.json({ error: 'Could not load bank activity.' }, { status: 500 });
  }
});
