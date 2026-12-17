import { NextRequest, NextResponse } from 'next/server';
import { getAppVersions, updateFor } from '@/lib/app-versions';

export const dynamic = 'force-dynamic';

/** GET /api/app-version?platform=android|ios&build=55 — is there a newer app? (no sign-in needed) */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const os = q.get('platform') === 'ios' ? 'ios' : q.get('platform') === 'android' ? 'android' : null;
  const build = Number(q.get('build'));
  if (!os || !Number.isFinite(build)) return NextResponse.json({ error: 'platform and build are needed' }, { status: 400 });
  return NextResponse.json({ success: true, data: updateFor(await getAppVersions(), os, build) }, { headers: { 'Cache-Control': 'no-store' } });
}
