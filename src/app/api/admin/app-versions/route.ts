import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import { appVersionsSchema, getAppVersions, saveAppVersions } from '@/lib/app-versions';

/** GET: the current/minimum app builds, and the last build numbers Codemagic took. */
export const GET = withRoles(['super_admin'], async () => {
  const [versions, built] = await Promise.all([
    getAppVersions(),
    prisma.systemConfig.findMany({ where: { key: { startsWith: 'app_build_number:' } }, select: { key: true, value: true, updatedAt: true } }),
  ]);
  const lastBuilt = Object.fromEntries(built.map((b) => [b.key.split(':')[1], { build: Number(b.value), at: b.updatedAt }]));
  return NextResponse.json({ success: true, data: { versions, lastBuilt } });
});

/** PUT: change them. */
export const PUT = withRoles(['super_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const parsed = appVersionsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the values.' }, { status: 400 });
  const v = parsed.data;
  if (v.android.minimum > v.android.latest && v.android.latest > 0) return NextResponse.json({ error: 'Android: the minimum can’t be above the latest.' }, { status: 400 });
  if (v.ios.minimum > v.ios.latest && v.ios.latest > 0) return NextResponse.json({ error: 'iPhone: the minimum can’t be above the latest.' }, { status: 400 });
  await saveAppVersions(v);
  await prisma.auditLog.create({ data: { userId: ctx.user.sub, action: 'app_versions_changed', resource: 'system_config', resourceId: 'app_versions',
    details: `Android latest ${v.android.latest} (minimum ${v.android.minimum}); iPhone latest ${v.ios.latest} (minimum ${v.ios.minimum}).` } }).catch(() => null);
  return NextResponse.json({ success: true, data: { versions: v } });
});
