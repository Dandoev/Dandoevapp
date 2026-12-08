import { NextRequest, NextResponse } from 'next/server';
import { withRoles, getClientIp, type ApiContext } from '@/lib/api-handler';
import { fetchMonoProveCustomer, getMonoAccountSummary, getMonoIdentity, getMonoStatement } from '@/lib/mono';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

/** Keep Mono's identity fields readable: drop empty values and very large blobs (except a photo). */
function tidy(obj: unknown, depth = 0): unknown {
  if (obj === null || obj === undefined || obj === '') return undefined;
  if (typeof obj === 'string') return obj.length > 400_000 ? undefined : obj;
  if (typeof obj !== 'object') return obj;
  if (Array.isArray(obj)) return depth > 3 ? undefined : obj.map((v) => tidy(v, depth + 1)).filter((v) => v !== undefined);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    const t = tidy(v, depth + 1);
    if (t !== undefined && !(typeof t === 'object' && !Array.isArray(t) && Object.keys(t as object).length === 0)) out[k] = t;
  }
  return out;
}

/**
 * GET /api/admin/users/:id/mono-profile  (super admin)
 * Everything Mono holds for this customer, in one place: their Mono Prove identity
 * (NIN details, blacklist status) and, for each bank account they linked, the account,
 * its identity (name, BVN, phone, email, date of birth, address) and six months of transactions
 * (totals, month by month, and the latest 50). A PDF statement is built on request (mono-statement).
 * Asked from Mono live; each view is recorded in the audit log.
 */
export const GET = withRoles(['super_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const user = await prisma.user.findUnique({ where: { id }, select: { id: true, firstName: true, lastName: true, monoAccountId: true } });
  if (!user) return NextResponse.json({ error: 'Customer not found' }, { status: 404 });

  const [checks, proveJob] = await Promise.all([
    prisma.creditCheck.findMany({ where: { userId: id, monoAccountId: { not: null } }, select: { monoAccountId: true } }),
    prisma.smileIdJob.findFirst({ where: { userId: id, provider: 'mono', smileJobId: { not: null } }, orderBy: { createdAt: 'desc' }, select: { smileJobId: true, status: true, createdAt: true } }),
  ]);
  const accountIds = [...new Set([...checks.map((c) => c.monoAccountId!), user.monoAccountId].filter(Boolean) as string[])];

  const safe = async <T,>(fn: () => Promise<T>): Promise<{ ok: true; data: T } | { ok: false; error: string }> => {
    try { return { ok: true, data: await fn() }; } catch (e) { return { ok: false, error: (e as Error).message.replace(/^Mono API error \[\d+\]:\s*/, '').slice(0, 240) }; }
  };

  const [prove, accounts] = await Promise.all([
    proveJob?.smileJobId ? safe(async () => tidy(await fetchMonoProveCustomer(proveJob.smileJobId!))) : Promise.resolve(null),
    Promise.all(accountIds.map(async (accountId) => {
      const [summary, identity, statement] = await Promise.all([
        safe(() => getMonoAccountSummary(accountId)),
        safe(async () => tidy(await getMonoIdentity(accountId))),
        safe(async () => {
          const s = await getMonoStatement(accountId, 6);
          const byMonth = new Map<string, { month: string; credits: number; debits: number }>();
          for (const t of s.transactions) {
            const month = String(t.date).slice(0, 7);
            const m = byMonth.get(month) ?? { month, credits: 0, debits: 0 };
            if (t.type === 'credit') m.credits += t.amount / 100; else m.debits += t.amount / 100;
            byMonth.set(month, m);
          }
          return {
            months: 6,
            totalCredits: s.totalCredits / 100, totalDebits: s.totalDebits / 100,
            monthly: [...byMonth.values()].sort((a, b) => b.month.localeCompare(a.month)),
            recent: s.transactions.slice(0, 50).map((t) => ({ date: t.date, type: t.type, amount: t.amount / 100, narration: t.narration, balance: t.balance != null ? t.balance / 100 : null })),
          };
        }),
      ]);
      return { accountId, summary, identity, statement };
    })),
  ]);

  await prisma.auditLog.create({
    data: { userId: ctx.user.sub, action: 'mono_profile_viewed', resource: 'user', resourceId: id, ipAddress: getClientIp(req), details: `Viewed Mono data for ${user.firstName} ${user.lastName}.` },
  }).catch((e) => logger.warn({ error: e.message }, 'Audit log failed'));

  // Nothing from Mono here? The same person may have another DandoEV account that has it.
  let otherAccounts: { id: string; name: string; contact: string | null; joined: Date; hasBank: boolean; hasIdentityCheck: boolean }[] = [];
  if (!prove && accounts.length === 0 && user.firstName && user.lastName) {
    const same = await prisma.user.findMany({
      where: {
        id: { not: id }, NOT: { email: { endsWith: '@deleted.invalid' } },
        firstName: { equals: user.firstName, mode: 'insensitive' }, lastName: { equals: user.lastName, mode: 'insensitive' },
        OR: [{ monoAccountId: { not: null } }, { creditChecks: { some: { monoAccountId: { not: null } } } }, { smileIdJobs: { some: { provider: 'mono', smileJobId: { not: null } } } }],
      },
      select: {
        id: true, firstName: true, lastName: true, email: true, phone: true, createdAt: true, monoAccountId: true,
        _count: { select: { creditChecks: { where: { monoAccountId: { not: null } } }, smileIdJobs: { where: { provider: 'mono', smileJobId: { not: null } } } } },
      },
      take: 5,
    });
    otherAccounts = same.map((u) => ({
      id: u.id, name: `${u.firstName} ${u.lastName}`.trim(),
      contact: [u.email && !/@phone\.dandoev\./.test(u.email) ? u.email : null, u.phone].filter(Boolean).join(' · ') || null,
      joined: u.createdAt, hasBank: !!u.monoAccountId || u._count.creditChecks > 0, hasIdentityCheck: u._count.smileIdJobs > 0,
    }));
  }

  return NextResponse.json({
    success: true,
    data: { prove: prove ? { checkedAt: proveJob?.createdAt, ourStatus: proveJob?.status, ...prove } : null, accounts, otherAccounts, fetchedAt: new Date().toISOString() },
  });
});
