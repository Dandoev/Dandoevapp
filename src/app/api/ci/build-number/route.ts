import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { getSetting } from '@/lib/integration-settings';

export const dynamic = 'force-dynamic';

/**
 * The last app build number already used, per platform, before this counter existed:
 * the next build gets one more. (Android: version code 54 was the last Play upload. DandoEv Riders is its own app and counts from 1.)
 */
const STARTS_AFTER: Record<string, number> = { android: 54, ios: 0, 'rider-android': 0 };

function authorised(req: NextRequest, secret: string): boolean {
  if (secret.length < 16) return false;
  const given = Buffer.from((req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, ''));
  const want = Buffer.from(secret);
  return given.length === want.length && timingSafeEqual(given, want);
}

/**
 * POST /api/ci/build-number?platform=android   (Authorization: Bearer <CRON_SECRET>)
 * Called by Codemagic at the start of a store build: returns the next build number
 * (android: 55, then 56, …) and remembers it, so every build gets a new, higher number
 * with nothing to change by hand. A build that fails later still used its number; the
 * store only needs each upload to be higher than the last, so gaps are fine.
 *
 * POST …?platform=android&last=60 sets the last number used (e.g. after uploading one by
 * hand with a number this counter didn't give out); the next build then gets 61.
 */
export async function POST(req: NextRequest) {
  const secret = await getSetting('CRON_SECRET');
  if (!secret) return NextResponse.json({ error: 'CRON_SECRET is not set on the server' }, { status: 503 });
  if (!authorised(req, secret)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const platform = req.nextUrl.searchParams.get('platform') ?? '';
  if (!(platform in STARTS_AFTER)) return NextResponse.json({ error: 'platform must be android, ios or rider-android' }, { status: 400 });
  const key = `app_build_number:${platform}`;

  const lastParam = req.nextUrl.searchParams.get('last');
  if (lastParam !== null) {
    const last = Number(lastParam);
    if (!Number.isInteger(last) || last < 0 || last > 2_000_000_000) return NextResponse.json({ error: 'last must be a whole number' }, { status: 400 });
    await prisma.systemConfig.upsert({ where: { key }, create: { key, value: String(last) }, update: { value: String(last) } });
    logger.info({ platform, last }, 'App build number counter set');
    return NextResponse.json({ platform, last, next: last + 1 });
  }

  // One statement, so two builds started together can't get the same number.
  const first = STARTS_AFTER[platform] + 1;
  const rows = await prisma.$queryRaw<{ value: string }[]>`
    INSERT INTO "system_configs" ("id", "key", "value", "updatedAt")
    VALUES (gen_random_uuid()::text, ${key}, ${String(first)}, now())
    ON CONFLICT ("key") DO UPDATE SET "value" = ("system_configs"."value"::bigint + 1)::text, "updatedAt" = now()
    RETURNING "value"`;
  const buildNumber = Number(rows[0]?.value);
  logger.info({ platform, buildNumber }, 'App build number given out');
  return new NextResponse(String(buildNumber), { headers: { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' } });
}
