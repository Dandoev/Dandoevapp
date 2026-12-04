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

export async function createCode(userId: string, phone: string): Promise<{ code: string } | { retryAfter: number }> {
  const existing = await load(userId);
  if (existing) {
    const wait = RESEND_AFTER_SECONDS - Math.floor((Date.now() - existing.sentAt) / 1000);
    if (wait > 0 && existing.phone === phone) return { retryAfter: wait };
  }
  const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
  const pending: Pending = { phone, hash: hash(userId, code), attempts: 0, sentAt: Date.now() };
  await redis.set(key(userId), JSON.stringify(pending), 'EX', CODE_TTL_SECONDS);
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
    await redis.del(key(userId));
    return { ok: true, phone: pending.phone };
  }

  pending.attempts += 1;
  const ttl = await redis.ttl(key(userId));
  await redis.set(key(userId), JSON.stringify(pending), 'EX', Math.max(ttl, 1));
  const attemptsLeft = MAX_ATTEMPTS - pending.attempts;
  return attemptsLeft > 0 ? { ok: false, reason: 'wrong', attemptsLeft } : { ok: false, reason: 'locked' };
}

async function load(userId: string): Promise<Pending | null> {
  const raw = await redis.get(key(userId));
  return raw ? (JSON.parse(raw) as Pending) : null;
}
