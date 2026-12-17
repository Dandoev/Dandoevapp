// ============================================================
// When the daily run happens (savings, repayment collection, overdue fees, reminders).
// Admin → Loan Settings sets the time of day (Lagos time) and can switch it off.
// A scheduler outside the server (the GitHub "Keep server awake" workflow) calls
// POST /api/cron/daily-ops every few minutes; the run starts on the first call at or
// after the set time and happens once per day. Staff can also run it by hand
// ("Run now" counts as that day's run).
// Stored in system_configs: the settings, the last run, and one claim row per day.
// ============================================================
import prisma from './prisma';
import logger from './logger';
import { performDailyOps, type DailyOpsResult } from './workers/sweep-worker';

const SCHEDULE_KEY = 'daily_ops_schedule';
const LAST_RUN_KEY = 'daily_ops_last_run';
const CLAIM_PREFIX = 'daily_ops_run:';

/** Nigeria is UTC+1 all year (no daylight saving). */
const LAGOS_OFFSET_MS = 60 * 60_000;

export type DailyOpsSchedule = { enabled: boolean; time: string };
export type DailyOpsLastRun = {
  date: string;          // Lagos date, YYYY-MM-DD
  trigger: 'schedule' | 'manual';
  by?: string;           // staff id for a manual run
  server?: string;       // which server ran it: 'render' or 'aws'
  startedAt: string;
  finishedAt?: string;
  ok?: boolean;
  result?: DailyOpsResult;
  error?: string;
};

export const DEFAULT_SCHEDULE: DailyOpsSchedule = { enabled: true, time: '09:00' };
export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Today's Lagos date (YYYY-MM-DD) and time (HH:MM). */
export function lagosClock(at: Date = new Date()): { date: string; time: string } {
  const iso = new Date(at.getTime() + LAGOS_OFFSET_MS).toISOString();
  return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
}

async function readJson<T>(key: string): Promise<T | null> {
  const row = await prisma.systemConfig.findUnique({ where: { key } });
  if (!row) return null;
  try { return JSON.parse(row.value) as T; } catch { return null; }
}

async function writeJson(key: string, value: unknown) {
  const v = JSON.stringify(value);
  await prisma.systemConfig.upsert({ where: { key }, create: { key, value: v }, update: { value: v } });
}

export async function getSchedule(): Promise<DailyOpsSchedule> {
  const s = await readJson<Partial<DailyOpsSchedule>>(SCHEDULE_KEY);
  return {
    enabled: typeof s?.enabled === 'boolean' ? s.enabled : DEFAULT_SCHEDULE.enabled,
    time: s?.time && TIME_PATTERN.test(s.time) ? s.time : DEFAULT_SCHEDULE.time,
  };
}

export async function saveSchedule(s: DailyOpsSchedule) {
  await writeJson(SCHEDULE_KEY, s);
}

export async function getLastRun(): Promise<DailyOpsLastRun | null> {
  return readJson<DailyOpsLastRun>(LAST_RUN_KEY);
}

/**
 * The date the run works on. Repayments fall due at midnight UTC, so between midnight and
 * 1 am Lagos the server's (UTC) day is still yesterday: move it forward to today's Lagos date.
 */
function runDate(now: Date, lagosDate: string): Date {
  return new Date(Math.max(now.getTime(), Date.parse(`${lagosDate}T00:00:00Z`)));
}

async function run(trigger: DailyOpsLastRun['trigger'], date: string, by?: string): Promise<DailyOpsLastRun> {
  const now = new Date();
  const record: DailyOpsLastRun = { date, trigger, by, server: process.env.RENDER ? 'render' : 'aws', startedAt: now.toISOString() };
  await writeJson(LAST_RUN_KEY, record);
  try {
    record.result = await performDailyOps(runDate(now, date));
    record.ok = true;
  } catch (error) {
    record.ok = false;
    record.error = (error as Error).message.slice(0, 300);
  }
  record.finishedAt = new Date().toISOString();
  await writeJson(LAST_RUN_KEY, record);
  return record;
}

export type ScheduledOutcome =
  | { ran: false; reason: 'disabled' | 'not_yet' | 'already_ran'; time: string; now: string }
  | { ran: true; run: DailyOpsLastRun };

/** Called by the scheduler: runs once per Lagos day, at or after the set time. */
export async function runScheduledDailyOps(): Promise<ScheduledOutcome> {
  const schedule = await getSchedule();
  const clock = lagosClock();
  if (!schedule.enabled) return { ran: false, reason: 'disabled', time: schedule.time, now: clock.time };
  if (clock.time < schedule.time) return { ran: false, reason: 'not_yet', time: schedule.time, now: clock.time };

  // Claim today: the key is unique, so only one call per day gets past this line.
  const claimKey = CLAIM_PREFIX + clock.date;
  // skipDuplicates: an existing claim is the normal case (every ping after today's run), so
  // don't let Prisma log it as a unique-key error.
  const claimed = await prisma.systemConfig.createMany({ data: [{ key: claimKey, value: new Date().toISOString() }], skipDuplicates: true });
  if (claimed.count === 0) return { ran: false, reason: 'already_ran', time: schedule.time, now: clock.time };

  logger.info({ date: clock.date, time: clock.time }, 'Scheduled daily run starting');
  const result = await run('schedule', clock.date);
  // A failed run gives the claim back, so the next call (a few minutes later) tries again.
  if (!result.ok) await prisma.systemConfig.delete({ where: { key: claimKey } }).catch(() => {});
  return { ran: true, run: result };
}

/**
 * Staff "Run now". Always runs. It also counts as today's run, so the scheduled time
 * later today is skipped (no second set of reminders).
 */
export async function runDailyOpsNow(by: string): Promise<DailyOpsLastRun> {
  const { date } = lagosClock();
  await prisma.systemConfig.createMany({ data: [{ key: CLAIM_PREFIX + date, value: new Date().toISOString() }], skipDuplicates: true });
  return run('manual', date, by);
}
