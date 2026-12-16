import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NextResponse } from 'next/server';
import { runScheduledDailyOps } from '@/lib/daily-ops-schedule';
import logger from '@/lib/logger';

export const dynamic = 'force-dynamic';

let lastKick = 0;

/** The commit this server runs: Render says it; on AWS the checkout's HEAD is the commit itself. */
const VERSION = (() => {
  const fromHost = process.env.RENDER_GIT_COMMIT;
  if (fromHost) return fromHost.slice(0, 7);
  try {
    const head = readFileSync(join(process.cwd(), '.git', 'HEAD'), 'utf8').trim();
    return /^[0-9a-f]{40}$/.test(head) ? head.slice(0, 7) : undefined;
  } catch {
    return undefined;
  }
})();

/**
 * The keep-awake ping (every few minutes) also starts the day's collection once it is time,
 * so collection doesn't depend on the scheduler also having CRON_SECRET. It is safe to call
 * often: runScheduledDailyOps runs once per Lagos day, at or after the set time, and every
 * other call does nothing. It runs after the answer is sent, so the ping stays fast.
 */
function kickDailyOps() {
  if (Date.now() - lastKick < 3 * 60_000) return;
  lastKick = Date.now();
  runScheduledDailyOps()
    .then((outcome) => { if (outcome.ran) logger.info({ ok: outcome.run.ok }, 'Daily run started from the keep-awake ping'); })
    .catch((error) => logger.error({ error: (error as Error).message }, 'Daily run from the keep-awake ping failed'));
}

/** Lightweight endpoint for Render health checks and uptime monitors. */
export function GET() {
  kickDailyOps();
  return NextResponse.json({ status: 'ok', service: 'dandoev-api', version: VERSION, timestamp: new Date().toISOString() }, {
    headers: { 'Cache-Control': 'no-store' },
  });
}
