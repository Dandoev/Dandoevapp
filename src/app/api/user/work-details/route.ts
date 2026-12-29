import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { cleanWorkAreas, currentCompany, HAUL_RIDER, HAUL_RIDER_HINT, isWorkType, MAX_WORK_AREAS, WORK_AREAS, WORK_TYPES } from '@/lib/work-details';
import prisma from '@/lib/prisma';

/** GET /api/user/work-details — the rider's kind of work, company and areas, and the lists to choose from. */
export const GET = withAuth(async (_req: NextRequest, ctx: ApiContext) => {
  const user = await prisma.user.findUnique({ where: { id: ctx.user.sub }, select: {
    workAreas: true, employmentStatus: true,
    riderVerifications: { orderBy: { createdAt: 'desc' }, select: { status: true, expiresAt: true, platform: { select: { name: true } } } },
  } });
  return NextResponse.json({
    success: true,
    data: {
      workType: isWorkType(user?.employmentStatus) ? user.employmentStatus : null,
      // Shown only: a new company needs a new dashboard screenshot (POST /api/rider-verification).
      company: currentCompany(user?.riderVerifications ?? []),
      areas: user?.workAreas ?? [],
      workTypes: WORK_TYPES, areaOptions: WORK_AREAS, haulRider: HAUL_RIDER, haulRiderHint: HAUL_RIDER_HINT, maxAreas: MAX_WORK_AREAS,
    },
  });
});

/** PATCH /api/user/work-details  { workType, areas: string[] } — replaces both. */
export const PATCH = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const body = await req.json().catch(() => null);
  if (!isWorkType(body?.workType)) return NextResponse.json({ error: 'Choose what describes your work.' }, { status: 400 });
  const checked = cleanWorkAreas(body.areas);
  if (!checked.areas) return NextResponse.json({ error: checked.error }, { status: 400 });
  await prisma.user.update({ where: { id: ctx.user.sub }, data: { employmentStatus: body.workType, workAreas: checked.areas } });
  return NextResponse.json({ success: true, data: { workType: body.workType, areas: checked.areas } });
});
