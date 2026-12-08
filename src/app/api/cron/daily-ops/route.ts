import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { runScheduledDailyOps } from '@/lib/daily-ops-schedule';
import logger from '@/lib/logger';
import { getSetting } from '@/lib/integration-settings';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

function authorised(req: NextRequest, secret: string): boolean {
  if (secret.length < 16) return false;
  const given = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * POST /api/cron/daily-ops
 * Called every few minutes by the scheduler (GitHub "Keep server awake" workflow) with
 * `Authorization: Bearer <CRON_SECRET>`. Starts the daily run once per day, at or after
 * the time set in Admin → Loan Settings; every other call answers without doing anything.
 */
export async function POST(req: NextRequest) {
  // Admin → Integrations → Scheduled collection, or CRON_SECRET on the server.
  const secret = await getSetting('CRON_SECRET');
  if (!secret) return NextResponse.json({ error: 'CRON_SECRET is not set' }, { status: 503 });
  if (!authorised(req, secret)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const outcome = await runScheduledDailyOps();
    return NextResponse.json(outcome, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    logger.error({ error: (error as Error).message }, 'Scheduled daily run failed to start');
    return NextResponse.json({ error: 'Daily run failed to start' }, { status: 500 });
  }
}
