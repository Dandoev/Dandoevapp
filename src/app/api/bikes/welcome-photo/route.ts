import { NextRequest, NextResponse } from 'next/server';
import { publicOrigin } from '@/lib/public-origin';
import { welcomePhotoPath } from '@/lib/bike-badge';

/**
 * GET /api/bikes/welcome-photo — the bike photo on the app's welcome screen (the bike chosen
 * in Admin → Bikes → Photo badge, with the badge on it). The app keeps its built-in picture
 * when this fails.
 */
export async function GET(req: NextRequest) {
  const p = await welcomePhotoPath().catch(() => null);
  if (!p) return new NextResponse('Not found', { status: 404 });
  return NextResponse.redirect(new URL(p, publicOrigin(req)), { status: 302, headers: { 'Cache-Control': 'public, max-age=300' } });
}
