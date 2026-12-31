// ============================================================
// Rider app sign-in (BRD REG-01–05): chassis number → 6-digit code by SMS to the
// phone DandoEv already holds → a session bound to that rider and bike.
//
// - Or the phone number on the account instead of the chassis number: the code goes to that
//   phone, and opens the bike the rider got most recently.
// - Unknown, unassigned, retired or mismatched chassis numbers get one generic
//   answer, so nobody learns whose bike a chassis belongs to.
// - App store reviewers can't get the SMS: the one test bike set in Admin → Integrations →
//   App store review signs in with a fixed code instead. Off unless both keys are set.
// - One active phone per rider: a new sign-in ends the old session.
// - If the finance app reassigns the bike, the next request finds the rider no
//   longer on the latest receipt and ends the session (REG-05).
// ============================================================
import crypto from 'crypto';
import prisma from '../prisma';
import { sendSms } from '../termii';
import logger from '../logger';
import { currentRiderOf, loanByChassis, normalizeChassis, sha256 } from './common';
import { normalizeNigerianPhone } from '../phone-verification';
import { getSetting } from '../integration-settings';

/**
 * The allocated bike unit for a chassis number. Bikes handed over on a loan often aren't
 * in the stock register yet (staff type the chassis on the loan), so when a loan whose rider
 * has the bike (see loanByChassis) has this chassis, the unit is added (or marked allocated) here.
 */
async function bikeUnitForSignIn(chassis: string) {
  const unit = await prisma.bikeUnit.findUnique({ where: { chassisNumber: chassis }, select: { id: true, status: true } });
  if (unit?.status === 'allocated') return unit;
  if (unit && unit.status !== 'in_stock') return null; // repossessed or retired
  const loan = await loanByChassis(chassis);
  if (!loan) return null;
  const note = `Allocated to application ${loan.id.slice(0, 8)} (rider app sign-in)`;
  if (unit) return prisma.bikeUnit.update({ where: { id: unit.id }, data: { status: 'allocated', notes: note }, select: { id: true, status: true } });
  return prisma.bikeUnit.upsert({
    where: { chassisNumber: chassis },
    create: { bikeId: loan.bikeId, chassisNumber: chassis, status: 'allocated', notes: note, createdBy: 'rider-app' },
    update: {},
    select: { id: true, status: true },
  });
}

export class RiderAuthError extends Error {
  constructor(message: string, public status: number, public code: string) {
    super(message);
  }
}

const CODE_TTL_MS = 10 * 60_000;
const MAX_ATTEMPTS = 5;
const NOT_FOUND = "We couldn't find a bike with that chassis number assigned to you. Check it against your handover receipt, or call DandoEv.";

const mask = (phone: string) => {
  const d = phone.replace(/\D/g, '');
  return `+234 ••• ••• ${d.slice(-4)}`;
};

/** The fixed sign-in code of the store reviewers' test bike, or null for every other bike. */
async function reviewCode(chassis: string): Promise<string | null> {
  const [bike, code] = await Promise.all([getSetting('RIDER_REVIEW_CHASSIS'), getSetting('RIDER_REVIEW_CODE')]);
  return bike && code && /^\d{6}$/.test(code) && normalizeChassis(bike) === chassis ? code : null;
}

/** Step 1: find the bike and its rider, text them a code. */
export async function startRiderSignIn(chassisRaw: string) {
  const chassis = normalizeChassis(chassisRaw);
  if (chassis.length < 6) throw new RiderAuthError(NOT_FOUND, 404, 'unknown_chassis');

  const unit = await bikeUnitForSignIn(chassis);
  if (!unit) throw new RiderAuthError(NOT_FOUND, 404, 'unknown_chassis');
  const rider = await currentRiderOf(unit.id);
  if (!rider) throw new RiderAuthError(NOT_FOUND, 404, 'unknown_chassis');
  const user = await prisma.user.findUnique({ where: { id: rider.userId }, select: { id: true, phone: true } });
  if (!user?.phone) {
    throw new RiderAuthError('There is no phone number on your DandoEv account. Call DandoEv to add one.', 409, 'no_phone');
  }

  return sendCode(user.id, user.phone, unit.id, await reviewCode(chassis));
}

/** The bike unit a customer rides now: their newest receipt or loan that still stands. */
async function currentBikeOf(userId: string): Promise<string | null> {
  const receipts = await prisma.receipt.findMany({ where: { userId, status: 'issued' }, orderBy: { issuedAt: 'desc' }, select: { bikeUnitId: true }, take: 10 });
  for (const r of receipts) {
    if ((await currentRiderOf(r.bikeUnitId))?.userId === userId) return r.bikeUnitId;
  }
  const loans = await prisma.loan.findMany({ where: { userId, status: { in: ['approved', 'active', 'completed', 'defaulted'] }, chassisNumber: { not: null } }, orderBy: { createdAt: 'desc' }, select: { chassisNumber: true }, take: 10 });
  for (const l of loans) {
    const unit = await bikeUnitForSignIn(normalizeChassis(l.chassisNumber!));
    if (unit && (await currentRiderOf(unit.id))?.userId === userId) return unit.id;
  }
  return null;
}

/**
 * Step 1 with a phone number. The answer is the same whether or not the number is a rider's,
 * so nobody can find out who rides for DandoEv by trying numbers.
 */
export async function startRiderSignInByPhone(phoneRaw: string) {
  const phone = normalizeNigerianPhone(phoneRaw);
  if (!phone) throw new RiderAuthError('Enter a Nigerian mobile number, like 0803 000 0000.', 400, 'bad_phone');
  const user = await prisma.user.findFirst({ where: { phone: { in: [phone, phone.slice(1), `0${phone.slice(4)}`] } }, select: { id: true, phone: true } });
  const unitId = user ? await currentBikeOf(user.id) : null;
  if (!user?.phone || !unitId) return { requestId: crypto.randomUUID(), maskedPhone: mask(phone) };
  return sendCode(user.id, user.phone, unitId);
}

/** Text a new code, or with [fixed] (the reviewers' test bike) save that one and text nobody. */
async function sendCode(userId: string, phone: string, bikeUnitId: string, fixed: string | null = null) {
  const code = fixed ?? String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const otp = await prisma.opsRiderOtp.create({
    data: { userId, bikeUnitId, codeHash: sha256(`${code}:${userId}`), expiresAt: new Date(Date.now() + CODE_TTL_MS) },
  });

  const devCode = process.env.NODE_ENV !== 'production' ? process.env.RIDER_OTP_DEV_CODE : undefined;
  if (!devCode && !fixed) {
    try {
      await sendSms(phone, `Your DandoEv Riders code is ${code}. It expires in 10 minutes. Don't share it.`, 'otp');
    } catch (e) {
      logger.error({ error: (e as Error).message }, 'Rider sign-in SMS failed');
      throw new RiderAuthError("We couldn't send the code just now. Try again in a minute.", 502, 'sms_failed');
    }
  }
  return { requestId: otp.id, maskedPhone: mask(phone) };
}

/** Step 2: check the code, open a session, end any older one. */
export async function verifyRiderSignIn(requestId: string, code: string) {
  const otp = await prisma.opsRiderOtp.findUnique({ where: { id: requestId } });
  const wrong = new RiderAuthError("That code isn't right. Check the text and try again.", 400, 'wrong_code');
  if (!otp || otp.usedAt) throw wrong;
  if (otp.expiresAt < new Date()) throw new RiderAuthError('That code has expired. Ask for a new one.', 400, 'code_expired');
  if (otp.attempts >= MAX_ATTEMPTS) throw new RiderAuthError('Too many tries. Ask for a new code.', 429, 'too_many_attempts');

  const devCode = process.env.NODE_ENV !== 'production' ? process.env.RIDER_OTP_DEV_CODE : undefined;
  const ok = (devCode && code === devCode) || otp.codeHash === sha256(`${code}:${otp.userId}`);
  if (!ok) {
    await prisma.opsRiderOtp.update({ where: { id: otp.id }, data: { attempts: { increment: 1 } } });
    throw wrong;
  }

  // Still the rider of this bike? (It may have been reassigned since the code was sent.)
  const rider = await currentRiderOf(otp.bikeUnitId);
  if (rider?.userId !== otp.userId) throw new RiderAuthError(NOT_FOUND, 404, 'unknown_chassis');

  const token = crypto.randomBytes(32).toString('base64url');
  await prisma.$transaction([
    prisma.opsRiderOtp.update({ where: { id: otp.id }, data: { usedAt: new Date() } }),
    prisma.opsRiderSession.updateMany({ where: { userId: otp.userId, revokedAt: null }, data: { revokedAt: new Date() } }),
    prisma.opsRiderSession.create({ data: { userId: otp.userId, bikeUnitId: otp.bikeUnitId, tokenHash: sha256(token) } }),
    prisma.auditLog.create({ data: { userId: otp.userId, action: 'rider_app_sign_in', resource: 'bike_unit', resourceId: otp.bikeUnitId, details: 'Signed in to DandoEv Riders with an SMS code' } }),
  ]);
  return { token, userId: otp.userId, bikeUnitId: otp.bikeUnitId };
}

export interface RiderSession { userId: string; bikeUnitId: string; sessionId: string }

/** The rider behind a Bearer token, or null. Ends the session if the bike was reassigned. */
export async function riderFromToken(authHeader: string | null): Promise<RiderSession | null> {
  const token = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : null;
  if (!token) return null;
  const s = await prisma.opsRiderSession.findUnique({ where: { tokenHash: sha256(token) } });
  if (!s || s.revokedAt) return null;
  const rider = await currentRiderOf(s.bikeUnitId);
  if (rider?.userId !== s.userId) {
    await prisma.opsRiderSession.update({ where: { id: s.id }, data: { revokedAt: new Date() } });
    return null;
  }
  if (Date.now() - s.lastUsedAt.getTime() > 10 * 60_000) {
    await prisma.opsRiderSession.update({ where: { id: s.id }, data: { lastUsedAt: new Date() } });
  }
  return { userId: s.userId, bikeUnitId: s.bikeUnitId, sessionId: s.id };
}

export async function signOutRider(sessionId: string) {
  await prisma.opsRiderSession.update({ where: { id: sessionId }, data: { revokedAt: new Date() } });
}
