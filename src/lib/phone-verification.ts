// ============================================================
// Phone verification — 6-digit SMS code (Termii), held in Redis
// ============================================================
import crypto from 'crypto';
import redis from './redis';

export const CODE_TTL_SECONDS = 600;
export const RESEND_AFTER_SECONDS = 60;
export const MAX_ATTEMPTS = 5;

/** +234XXXXXXXXXX from 0803…, 803…, 234803… or +234803…; null if it isn't a Nigerian mobile number. */
export function normalizeNigerianPhone(input: string): string | null {
  const digits = input.replace(/[^\d]/g, '');
  const local = digits.startsWith('234') ? digits.slice(3) : digits.startsWith('0') ? digits.slice(1) : digits;
  return /^[789][01]\d{8}$/.test(local) ? `+234${local}` : null;
}

export function maskPhone(phone: string): string {
  return `${phone.slice(0, 7)} ••• ${phone.slice(-4)}`;
}

const key = (userId: string) => `phone-otp:${userId}`;
const hash = (userId: string, code: string) => crypto.createHash('sha256').update(`${userId}:${code}`).digest('hex');

interface Pending { phone: string; hash: string; attempts: number; sentAt: number }

async function upstashCommand<T = unknown>(command: unknown[]): Promise<T | null> {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) return null;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(command),
    signal: AbortSignal.timeout(5_000),
  });
  if (!res.ok) throw new Error(`Upstash REST error [${res.status}]`);
  const data = (await res.json()) as { result?: T; error?: string };
  if (data.error) throw new Error(data.error);
  return (data.result ?? null) as T | null;
}

async function kvGet(k: string): Promise<string | null> {
  try {
    return await redis.get(k);
  } catch (err) {
    if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
      return await upstashCommand<string | null>(['GET', k]);
    }
    throw err;
  }
}

async function kvSetEx(k: string, seconds: number, value: string): Promise<void> {
  try {
    await redis.set(k, value, 'EX', seconds);
  } catch (err) {
    if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
      await upstashCommand(['SET', k, value, 'EX', seconds]);
      return;
    }
    throw err;
  }
}

async function kvDel(k: string): Promise<void> {
  try {
    await redis.del(k);
  } catch (err) {
    if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
      await upstashCommand(['DEL', k]);
      return;
    }
    throw err;
  }
}

async function kvTtl(k: string): Promise<number> {
  try {
    return await redis.ttl(k);
  } catch (err) {
    if (process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN) {
      return (await upstashCommand<number>(['TTL', k])) ?? 1;
    }
    throw err;
  }
}

export async function clearCode(userId: string): Promise<void> {
  await kvDel(key(userId));
}

export async function createCode(userId: string, phone: string): Promise<{ code: string } | { retryAfter: number }> {
  const existing = await load(userId);
  if (existing) {
    const wait = RESEND_AFTER_SECONDS - Math.floor((Date.now() - existing.sentAt) / 1000);
    if (wait > 0 && existing.phone === phone) return { retryAfter: wait };
  }
  const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
  const pending: Pending = { phone, hash: hash(userId, code), attempts: 0, sentAt: Date.now() };
  await kvSetEx(key(userId), CODE_TTL_SECONDS, JSON.stringify(pending));
  return { code };
}

export type CheckResult = { ok: true; phone: string } | { ok: false; reason: 'expired' | 'wrong' | 'locked'; attemptsLeft?: number };

export async function checkCode(userId: string, code: string): Promise<CheckResult> {
  const pending = await load(userId);
  if (!pending) return { ok: false, reason: 'expired' };
  if (pending.attempts >= MAX_ATTEMPTS) return { ok: false, reason: 'locked' };

  const expected = Buffer.from(pending.hash, 'hex');
  const given = Buffer.from(hash(userId, code), 'hex');
  if (crypto.timingSafeEqual(expected, given)) {
    await kvDel(key(userId));
    return { ok: true, phone: pending.phone };
  }

  pending.attempts += 1;
  const ttl = await kvTtl(key(userId));
  await kvSetEx(key(userId), Math.max(ttl, 1), JSON.stringify(pending));
  const attemptsLeft = MAX_ATTEMPTS - pending.attempts;
  return attemptsLeft > 0 ? { ok: false, reason: 'wrong', attemptsLeft } : { ok: false, reason: 'locked' };
}

async function load(userId: string): Promise<Pending | null> {
  const raw = await kvGet(key(userId));
  return raw ? (JSON.parse(raw) as Pending) : null;
}
