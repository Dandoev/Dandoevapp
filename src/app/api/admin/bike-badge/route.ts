import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { badgeSettingsSchema, getBadgeSettings, getBikeBadges, saveBadgeSettings } from '@/lib/bike-badge';
import prisma from '@/lib/prisma';

const ROLES = ['super_admin', 'operations_admin'];

/** GET /api/admin/bike-badge — the badge design, its default position, each bike's own position, and the bikes. */
export const GET = withRoles(ROLES, async () => {
  const [settings, perBike, bikes] = await Promise.all([
    getBadgeSettings(),
    getBikeBadges(),
    prisma.bike.findMany({ orderBy: { createdAt: 'desc' }, select: { id: true, name: true, brand: true, images: true } }),
  ]);
  return NextResponse.json({ success: true, data: { settings, perBike, bikes } });
});

/** PUT /api/admin/bike-badge — save the design and default position (the shop shows it straight away). */
export const PUT = withRoles(ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const parsed = badgeSettingsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the badge settings.' }, { status: 400 });
  if (parsed.data.enabled && !parsed.data.badgePng) return NextResponse.json({ error: 'The badge picture is missing. Reload the page and try again.' }, { status: 400 });
  const saved = await saveBadgeSettings(parsed.data);
  await prisma.auditLog.create({
    data: { userId: ctx.user.sub, action: 'bike_badge_updated', resource: 'system', resourceId: 'bike_badge', details: `Bike photo badge ${saved.enabled ? 'on' : 'off'}: "${saved.title}" / "${saved.tagline}"${saved.showQr ? `, QR to ${saved.qrUrl}` : ''}.` },
  }).catch(() => null);
  return NextResponse.json({ success: true, data: { settings: saved } });
});
