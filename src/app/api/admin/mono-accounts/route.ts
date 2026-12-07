import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { listMonoAccounts } from '@/lib/mono';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/**
 * GET /api/admin/mono-accounts
 * Every bank account connected through Mono (as on Mono's "Connected accounts"), with the
 * balance Mono last read, matched to the DandoEv rider who linked it.
 */
export const GET = withRoles(['super_admin', 'finance_admin'], async (_req: NextRequest, ctx: ApiContext) => {
  try {
    const { accounts, total } = await listMonoAccounts();
    const ids = accounts.map((a) => a.id);
    const [users, checks] = await Promise.all([
      prisma.user.findMany({ where: { monoAccountId: { in: ids } }, select: { id: true, firstName: true, lastName: true, phone: true, monoAccountId: true } }),
      prisma.creditCheck.findMany({
        where: { monoAccountId: { in: ids } },
        orderBy: { createdAt: 'desc' },
        select: { monoAccountId: true, loanId: true, user: { select: { id: true, firstName: true, lastName: true, phone: true } } },
      }),
    ]);
    const rider = new Map<string, { id: string; name: string; phone: string | null; loanId: string | null }>();
    for (const c of checks) {
      if (c.monoAccountId && !rider.has(c.monoAccountId)) rider.set(c.monoAccountId, { id: c.user.id, name: `${c.user.firstName} ${c.user.lastName}`.trim(), phone: c.user.phone, loanId: c.loanId });
    }
    for (const u of users) {
      if (u.monoAccountId && !rider.has(u.monoAccountId)) rider.set(u.monoAccountId, { id: u.id, name: `${u.firstName} ${u.lastName}`.trim(), phone: u.phone, loanId: null });
    }
    return NextResponse.json({
      success: true,
      data: {
        total,
        accounts: accounts.map((a) => ({ ...a, rider: rider.get(a.id) ?? null })),
        checkedAt: new Date().toISOString(),
      },
    });
  } catch (error) {
    logger.error({ error: (error as Error).message, requestId: ctx.requestId }, 'Listing Mono accounts failed');
    return NextResponse.json({ error: 'Mono could not return the connected accounts right now. Try again in a minute.' }, { status: 502 });
  }
});
