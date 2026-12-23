import { NextRequest, NextResponse } from 'next/server';
import { publicOrigin } from '@/lib/public-origin';
import { brandedPhoto, trimmedPhoto } from '@/lib/bike-badge';
import logger from '@/lib/logger';

type Params = { params: Promise<{ id: string; index: string }> };

/**
 * GET /api/bikes/:id/photo/:n?v=… — bike photo n with the DandoEv badge on it (public, for
 * the website and app). The `v` in the address changes whenever the badge or its position
 * changes, so the picture can be cached for a long time. If the badge is off for this bike,
 * or the photo can't be stamped, it sends the original photo instead. With `trim=1` (the
 * rider app) the empty space around the bike is cut off.
 */
export async function GET(req: NextRequest, { params }: Params) {
  const { id, index } = await params;
  const n = Number(index);
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || !Number.isInteger(n) || n < 0 || n > 50) {
    return new NextResponse('Not found', { status: 404 });
  }
  try {
    const photo = await (req.nextUrl.searchParams.get('trim') === '1' ? trimmedPhoto(id, n) : brandedPhoto(id, n));
    if (!photo) return new NextResponse('Not found', { status: 404 });
    if ('redirect' in photo) {
      return NextResponse.redirect(new URL(photo.redirect, publicOrigin(req)), { status: 302, headers: { 'Cache-Control': 'public, max-age=300' } });
    }
    return new NextResponse(new Uint8Array(photo.body), {
      headers: { 'Content-Type': photo.type, 'Cache-Control': 'public, max-age=604800, immutable', 'Content-Length': String(photo.body.length) },
    });
  } catch (error) {
    logger.error({ error: (error as Error).message, bikeId: id }, 'Bike photo failed');
    return new NextResponse('Photo unavailable', { status: 500 });
  }
}
