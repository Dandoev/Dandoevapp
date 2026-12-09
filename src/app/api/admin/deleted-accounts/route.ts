import { NextResponse } from 'next/server';
import { withRoles } from '@/lib/api-handler';
import prisma from '@/lib/prisma';

type Label = { name: string; phoneLast4: string | null; customerSince: string; deletedAt: string };

/**
 * GET /api/admin/deleted-accounts
 * Accounts that were deleted: when, by whom, why, how (customer request, staff, force),
 * and the plans kept on record. Personal data was erased; only a short label is kept
 * (first name, last initial, last 4 phone digits) for accounts deleted from 10 Dec 2026.
 */
export const GET = withRoles(['super_admin', 'compliance_officer', 'finance_admin', 'operations_admin'], async () => {
  const done = await prisma.accountDeletionRequest.findMany({
    where: { status: 'completed' },
    orderBy: { completedAt: 'desc' },
    take: 200,
    select: { id: true, userId: true, adminNotes: true, reviewedBy: true, requestedAt: true, completedAt: true },
  });
  const userIds = [...new Set(done.map((d) => d.userId))];
  const staffIds = [...new Set(done.map((d) => d.reviewedBy).filter((x): x is string => !!x))];

  const [labels, staff, loans, logs] = await Promise.all([
    prisma.systemConfig.findMany({ where: { key: { in: userIds.map((id) => `deleted_account:${id}`) } } }),
    prisma.user.findMany({ where: { id: { in: staffIds } }, select: { id: true, firstName: true, lastName: true } }),
    prisma.loan.findMany({
      where: { userId: { in: userIds } },
      select: { id: true, userId: true, status: true, totalRepayable: true, disbursedAt: true, rejectionReason: true, adminNotes: true, bike: { select: { name: true } } },
    }),
    prisma.auditLog.findMany({
      where: { resource: 'user', resourceId: { in: userIds }, action: { in: ['account_deleted_by_staff', 'account_force_deleted'] } },
      select: { resourceId: true, action: true },
    }),
  ]);

  const labelOf = new Map(labels.map((l) => { try { return [l.key.slice('deleted_account:'.length), JSON.parse(l.value) as Label]; } catch { return [l.key, null]; } }));
  const staffName = new Map(staff.map((s) => [s.id, `${s.firstName} ${s.lastName}`.trim()]));
  const how = new Map(logs.map((l) => [l.resourceId, l.action === 'account_force_deleted' ? 'force' : 'staff']));

  const data = done.map((d) => {
    const label = labelOf.get(d.userId) ?? null;
    const notes = d.adminNotes ?? '';
    const byStaff = how.get(d.userId) ?? (notes.startsWith('Deleted by staff') ? 'staff' : 'customer');
    return {
      id: d.id,
      ref: d.userId.slice(0, 8).toUpperCase(),
      name: label?.name ?? null,
      phoneLast4: label?.phoneLast4 ?? null,
      customerSince: label?.customerSince ?? null,
      deletedAt: d.completedAt,
      requestedAt: d.requestedAt,
      how: byStaff as 'customer' | 'staff' | 'force',
      by: d.reviewedBy ? staffName.get(d.reviewedBy) ?? 'Staff' : null,
      reason: notes.replace(/^Deleted by staff\.\s*Reason:\s*/, '') || null,
      loans: loans.filter((l) => l.userId === d.userId).map((l) => ({
        ref: l.id.slice(0, 8).toUpperCase(), bike: l.bike?.name ?? null, status: l.status,
        total: Number(l.totalRepayable ?? 0), pickedUp: !!l.disbursedAt,
        note: l.status === 'defaulted' ? l.adminNotes?.split(' · ').find((n) => n.includes('force-deleted')) ?? null : null,
      })),
    };
  });
  return NextResponse.json({ success: true, data });
});
