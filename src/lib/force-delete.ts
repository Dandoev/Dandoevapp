// ============================================================
// Force delete (super admin only): deleting a customer even though they owe money or have a
// plan. The super admin confirms with a 6-digit code sent to their own email and phone
// (valid 10 minutes, 5 tries, one use). Stored hashed in system_configs.
// ============================================================
import { createHash, randomInt, timingSafeEqual } from 'crypto';
import prisma from './prisma';
import logger from './logger';
import { sendEmail } from './resend';
import { sendSms } from './termii';
import { isPlaceholderEmail } from './signup-verification';

const PREFIX = 'force_delete:';
const MINUTES = 10;
const MAX_TRIES = 5;

type Pending = { hash: string; expiresAt: string; tries: number };

const key = (actorId: string, userId: string) => `${PREFIX}${actorId}:${userId}`;
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const mask = (s: string) => (s.includes('@') ? s.replace(/^(.{2}).*(@.*)$/, '$1•••$2') : `•••${s.slice(-4)}`);

export class ForceDeleteError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

/** Send the code to the super admin. Returns where it went (masked). */
export async function sendForceDeleteCode(actorId: string, userId: string, customerName: string): Promise<string[]> {
  const actor = await prisma.user.findUnique({ where: { id: actorId }, select: { email: true, phone: true, role: true } });
  if (actor?.role !== 'super_admin') throw new ForceDeleteError('Only a super admin can force delete an account.', 403);

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const pending: Pending = { hash: sha(`${actorId}:${userId}:${code}`), expiresAt: new Date(Date.now() + MINUTES * 60_000).toISOString(), tries: 0 };
  const v = JSON.stringify(pending);
  await prisma.systemConfig.upsert({ where: { key: key(actorId, userId) }, create: { key: key(actorId, userId), value: v }, update: { value: v } });

  const sentTo: string[] = [];
  const text = `DandoEV: ${code} is your code to FORCE DELETE the account of ${customerName}. It expires in ${MINUTES} minutes. If you didn't ask for this, change your password.`;
  if (actor.email && !isPlaceholderEmail(actor.email)) {
    await sendEmail(actor.email, 'Code to force delete a customer account',
      `<p>Your code to <strong>force delete</strong> the account of <strong>${customerName.replace(/[<>&]/g, '')}</strong>:</p>
<p style="font-size:28px;font-weight:800;letter-spacing:.25em">${code}</p>
<p>It expires in ${MINUTES} minutes. If you didn't ask for this, change your password straight away.</p>`).catch(() => {});
    sentTo.push(mask(actor.email));
  }
  if (actor.phone) {
    await sendSms(actor.phone, text, 'sms').catch((e) => logger.warn({ error: (e as Error).message }, 'Force delete code SMS failed'));
    sentTo.push(mask(actor.phone));
  }
  if (!sentTo.length) throw new ForceDeleteError('Your account has no email or phone to send the code to.', 409);

  await prisma.auditLog.create({
    data: { userId: actorId, action: 'force_delete_code_sent', resource: 'user', resourceId: userId, details: `Force delete code sent to ${sentTo.join(' and ')}.` },
  });
  return sentTo;
}

/** Check (and use up) the code. Throws if wrong, expired or used too often. */
export async function consumeForceDeleteCode(actorId: string, userId: string, code: string): Promise<void> {
  const k = key(actorId, userId);
  const row = await prisma.systemConfig.findUnique({ where: { key: k } });
  if (!row) throw new ForceDeleteError('Send a code first.', 400);
  const p = JSON.parse(row.value) as Pending;
  if (Date.parse(p.expiresAt) <= Date.now()) {
    await prisma.systemConfig.delete({ where: { key: k } }).catch(() => {});
    throw new ForceDeleteError('The code has expired. Send a new one.', 410);
  }
  if (p.tries >= MAX_TRIES) throw new ForceDeleteError('Too many wrong codes. Send a new one.', 429);
  const given = sha(`${actorId}:${userId}:${code.replace(/\s/g, '')}`);
  if (!timingSafeEqual(Buffer.from(given), Buffer.from(p.hash))) {
    await prisma.systemConfig.update({ where: { key: k }, data: { value: JSON.stringify({ ...p, tries: p.tries + 1 }) } });
    throw new ForceDeleteError(`That code isn't right (${MAX_TRIES - p.tries - 1} tries left).`, 400);
  }
  await prisma.systemConfig.delete({ where: { key: k } });
}
