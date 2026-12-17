// ============================================================
// Bike handover, confirmed by both sides.
//
// 1. Staff open "Hand over bike" on an approved plan: a one-time QR code and a 6-digit code
//    are made (valid 24 hours, single use; making a new one cancels the old). They can be
//    shown on screen or printed on the handover sheet.
// 2. The rider, signed in to the app, scans the QR (or types the code), checks the bike's
//    numbers and taps Confirm. Only the plan's own customer can use the code.
// 3. The plan starts that day (payments due from today) and the handover is recorded:
//    the staff member who handed it over, when, the rider's confirmation, and their location
//    if they allowed it.
//
// Stored in system_configs: `handover:<loanId>` (the open code, hashed) and
// `handover_done:<loanId>` (the record). Every step also goes in the audit log.
// ============================================================
import { createHash, randomBytes, randomInt, timingSafeEqual } from 'crypto';
import prisma from './prisma';
import { decryptField, encryptField } from './field-encryption';
import logger from './logger';
import { startRepayments, notifyPlanStarted, PLAN_START_TX } from './plan-start';

const OPEN_PREFIX = 'handover:';
const DONE_PREFIX = 'handover_done:';
export const HANDOVER_HOURS = 24;
const MAX_WRONG_TRIES = 5;
/** What the QR holds: dandoev-handover:<loanId>:<token>. */
const QR_PREFIX = 'dandoev-handover:';

type OpenCode = {
  tokenHash: string;
  codeHash: string;
  staffId: string;
  staffName: string;
  createdAt: string;
  expiresAt: string;
  wrongTries: number;
  /** The same QR and code, encrypted, so staff see them again after closing the window. */
  qrEnc?: string;
  codeEnc?: string;
};

export type HandoverRecord = {
  staffId: string;
  staffName: string;
  codeCreatedAt: string;
  confirmedAt: string;
  /** staff = "Mark bike received" without the rider's confirmation. */
  method: 'qr' | 'code' | 'staff';
  location: { latitude: number; longitude: number; accuracy: number | null } | null;
};

export class HandoverError extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const personName = (u: { firstName: string | null; lastName: string | null; email?: string | null } | null) =>
  [u?.firstName, u?.lastName].filter(Boolean).join(' ') || u?.email || 'Staff';

async function readJson<T>(key: string): Promise<T | null> {
  const row = await prisma.systemConfig.findUnique({ where: { key } });
  if (!row) return null;
  try { return JSON.parse(row.value) as T; } catch { return null; }
}
async function writeJson(key: string, value: unknown) {
  const v = JSON.stringify(value);
  await prisma.systemConfig.upsert({ where: { key }, create: { key, value: v }, update: { value: v } });
}

const bikeSelect = {
  id: true, userId: true, status: true, disbursedAt: true,
  chassisNumber: true, bikeSerialNumber: true, batteryNumber1: true, batteryNumber2: true, chargerNumber: true, imeiNumber: true,
  bike: { select: { name: true, brand: true, images: true } },
  user: { select: { firstName: true, lastName: true, phone: true } },
} as const;

async function loadLoan(loanId: string) {
  return prisma.loan.findUnique({ where: { id: loanId }, select: bikeSelect });
}
type HandoverLoan = NonNullable<Awaited<ReturnType<typeof loadLoan>>>;

/** The bike's recorded numbers, as staff and the rider see them at handover. */
export function bikeDetails(l: HandoverLoan) {
  return {
    loanId: l.id,
    reference: l.id.slice(0, 8).toUpperCase(),
    bike: `${l.bike.brand} ${l.bike.name}`.trim(),
    image: l.bike.images?.[0] ?? null,
    customer: personName(l.user),
    phone: l.user.phone,
    chassisNumber: l.chassisNumber,
    bikeSerialNumber: l.bikeSerialNumber,
    batteryNumber1: l.batteryNumber1,
    batteryNumber2: l.batteryNumber2,
    chargerNumber: l.chargerNumber,
    imeiNumber: l.imeiNumber,
  };
}

function assertReady(l: HandoverLoan | null): asserts l is HandoverLoan {
  if (!l) throw new HandoverError('Application not found.', 404);
  if (l.disbursedAt) throw new HandoverError('This bike has already been handed over; payments have started.', 409);
  if (l.status !== 'approved') throw new HandoverError('Only an approved plan can be handed over.', 409);
}

/** Staff: make a new handover code (replaces any open one). */
/** The plan's rule: no handover until the rider has approved a direct debit (Admin → Loan Settings). */
async function requireDirectDebit(userId: string, audience: 'staff' | 'rider') {
  const { assertDirectDebitForHandover, DirectDebitError } = await import('./direct-debit');
  try {
    await assertDirectDebitForHandover(userId, audience);
  } catch (e) {
    if (e instanceof DirectDebitError) throw new HandoverError(e.message, e.status);
    throw e;
  }
}

export async function createHandoverCode(loanId: string, staffId: string) {
  const loan = await loadLoan(loanId);
  assertReady(loan);
  await requireDirectDebit(loan.userId, 'staff');
  if (!loan.chassisNumber) throw new HandoverError('Record the bike’s chassis number first (approve with the bike’s numbers).', 409);

  const staff = await prisma.user.findUnique({ where: { id: staffId }, select: { firstName: true, lastName: true, email: true } });
  const token = randomBytes(18).toString('base64url');
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const now = new Date();
  const expiresAt = new Date(now.getTime() + HANDOVER_HOURS * 3600_000);
  const open: OpenCode = {
    tokenHash: sha(token), codeHash: sha(`${loanId}:${code}`),
    qrEnc: encryptField(`${QR_PREFIX}${loanId}:${token}`), codeEnc: encryptField(code),
    staffId, staffName: personName(staff), createdAt: now.toISOString(), expiresAt: expiresAt.toISOString(), wrongTries: 0,
  };
  await writeJson(OPEN_PREFIX + loanId, open);
  await prisma.auditLog.create({
    data: { userId: staffId, action: 'bike_handover_started', resource: 'loan', resourceId: loanId,
      details: `Handover code made for chassis ${loan.chassisNumber} (valid ${HANDOVER_HOURS} hours).` },
  });
  return { qr: `${QR_PREFIX}${loanId}:${token}`, code, expiresAt: expiresAt.toISOString(), details: bikeDetails(loan) };
}

/** Staff: is a code open, and has the rider confirmed? */
export async function handoverStatus(loanId: string) {
  const [open, done] = await Promise.all([
    readJson<OpenCode>(OPEN_PREFIX + loanId),
    readJson<HandoverRecord>(DONE_PREFIX + loanId),
  ]);
  const live = open && Date.parse(open.expiresAt) > Date.now() && open.wrongTries < MAX_WRONG_TRIES;
  let shown: { qr: string; code: string } | null = null;
  if (live && open.qrEnc && open.codeEnc) {
    try { shown = { qr: decryptField(open.qrEnc), code: decryptField(open.codeEnc) }; } catch { shown = null; }
  }
  return {
    // Staff only (this is read by the admin handover route): the open QR and code, to show them again.
    open: live ? { staffName: open.staffName, createdAt: open.createdAt, expiresAt: open.expiresAt, ...(shown ?? {}) } : null,
    done,
  };
}

/** The handover record (who handed over, when, how the rider confirmed), or null before handover. */
export async function handoverRecord(loanId: string): Promise<HandoverRecord | null> {
  return readJson<HandoverRecord>(DONE_PREFIX + loanId);
}

/** Staff: cancel an open code. */
export async function cancelHandoverCode(loanId: string) {
  await prisma.systemConfig.delete({ where: { key: OPEN_PREFIX + loanId } }).catch(() => {});
}

export type RiderInput = { qr?: string; code?: string };

/** Which of the rider's plans the QR or code is for, checked against the open code. */
async function match(userId: string, input: RiderInput): Promise<{ loan: HandoverLoan; open: OpenCode; method: 'qr' | 'code' }> {
  const qr = input.qr?.trim();
  const code = input.code?.replace(/\s/g, '');
  if (!qr && !code) throw new HandoverError('Scan the QR code or enter the 6-digit code.');

  // Plans of this rider waiting for their bike.
  const candidates = qr
    ? (() => {
        if (!qr.startsWith(QR_PREFIX)) throw new HandoverError('That isn’t a DandoEv handover code.');
        const [loanId] = qr.slice(QR_PREFIX.length).split(':');
        return [loanId];
      })()
    : (await prisma.loan.findMany({ where: { userId, status: 'approved', disbursedAt: null }, select: { id: true } })).map((l) => l.id);
  if (code && !/^[0-9]{6}$/.test(code)) throw new HandoverError('The code is 6 digits.');

  for (const loanId of candidates) {
    const open = await readJson<OpenCode>(OPEN_PREFIX + loanId);
    if (!open) continue;
    const loan = await loadLoan(loanId);
    if (!loan || loan.userId !== userId) {
      // Someone else's QR: never say whose.
      throw new HandoverError('This code is for another customer’s bike. Ask staff for yours.', 403);
    }
    assertReady(loan);
    if (Date.parse(open.expiresAt) <= Date.now()) throw new HandoverError('This code has expired. Ask staff to make a new one.', 410);
    if (open.wrongTries >= MAX_WRONG_TRIES) throw new HandoverError('Too many wrong tries. Ask staff to make a new code.', 429);

    const ok = qr
      ? same(sha(qr.slice(QR_PREFIX.length).split(':')[1] ?? ''), open.tokenHash)
      : same(sha(`${loanId}:${code}`), open.codeHash);
    if (ok) return { loan, open, method: qr ? 'qr' : 'code' };

    await writeJson(OPEN_PREFIX + loanId, { ...open, wrongTries: open.wrongTries + 1 });
    if (qr) throw new HandoverError('This QR code is no longer valid. Ask staff to show the latest one.', 410);
  }
  throw new HandoverError(code ? 'That code isn’t right, or it has expired. Check it with staff.' : 'No handover is waiting for this bike. Ask staff to start it.', 404);
}

/** Rider: check the code and see the bike's numbers before confirming. */
export async function checkHandover(userId: string, input: RiderInput) {
  const { loan, open } = await match(userId, input);
  return { ...bikeDetails(loan), staffName: open.staffName };
}

/** Rider: confirm they have the bike. Starts the plan. */
export async function confirmHandover(
  userId: string,
  input: RiderInput,
  location?: { latitude: number; longitude: number; accuracy?: number | null },
) {
  const { loan, open, method } = await match(userId, input);
  await requireDirectDebit(loan.userId, 'rider');
  const confirmedAt = new Date();
  const started = await prisma.$transaction(async (tx) => {
    // Single use: whoever deletes the open code first goes on.
    const gone = await tx.systemConfig.deleteMany({ where: { key: OPEN_PREFIX + loan.id } });
    if (!gone.count) throw new HandoverError('This code has just been used.', 409);
    const s = await startRepayments(tx, loan.id, confirmedAt);
    if (!s) throw new HandoverError('This plan could not be started. Ask staff to check it.', 409);
    if (location) {
      await tx.locationCheckpoint.create({
        data: { userId, loanId: loan.id, source: 'delivery', latitude: location.latitude, longitude: location.longitude, accuracyMeters: location.accuracy ?? null },
      });
    }
    const record: HandoverRecord = {
      staffId: open.staffId, staffName: open.staffName, codeCreatedAt: open.createdAt, confirmedAt: confirmedAt.toISOString(), method,
      location: location ? { latitude: location.latitude, longitude: location.longitude, accuracy: location.accuracy ?? null } : null,
    };
    const v = JSON.stringify(record);
    await tx.systemConfig.upsert({ where: { key: DONE_PREFIX + loan.id }, create: { key: DONE_PREFIX + loan.id, value: v }, update: { value: v } });
    await tx.auditLog.create({
      data: { userId, action: 'bike_handover_confirmed', resource: 'loan', resourceId: loan.id,
        details: `Rider confirmed they picked up the bike (chassis ${loan.chassisNumber}) by ${method === 'qr' ? 'scanning the QR code' : 'entering the code'}${location ? ', location recorded' : ''}. Handed over by ${open.staffName}. Payments start today.` },
    });
    await tx.notification.create({
      data: { userId: open.staffId, type: 'bike_handover', title: 'Bike handed over',
        message: `${personName(loan.user)} confirmed they picked up their ${loan.bike.name} (chassis ${loan.chassisNumber}). Payments start today.` },
    }).catch(() => {});
    return s;
  }, PLAN_START_TX);
  await notifyPlanStarted(started).catch((e) => logger.warn({ error: (e as Error).message }, 'Plan-start notice failed'));
  // The sale receipt, issued by the staff member who handed the bike over.
  const { issueHandoverReceipt } = await import('./receipts');
  await issueHandoverReceipt(loan.id, open.staffId);
  return { ...bikeDetails(loan), confirmedAt: confirmedAt.toISOString() };
}

/** Staff "Mark bike received" (no rider confirmation): kept on the record too. */
export async function recordStaffOnlyHandover(loanId: string, staffId: string) {
  const staff = await prisma.user.findUnique({ where: { id: staffId }, select: { firstName: true, lastName: true, email: true } });
  const now = new Date().toISOString();
  const record: HandoverRecord = { staffId, staffName: personName(staff), codeCreatedAt: now, confirmedAt: now, method: 'staff', location: null };
  await writeJson(DONE_PREFIX + loanId, record);
  await cancelHandoverCode(loanId);
  const { issueHandoverReceipt } = await import('./receipts');
  await issueHandoverReceipt(loanId, staffId);
}

export type BikeNumbers = {
  chassisNumber: string; batteryNumber1: string; chargerNumber: string;
  batteryNumber2?: string; bikeSerialNumber?: string; imeiNumber?: string;
};

const LABELS: Record<keyof BikeNumbers, string> = {
  chassisNumber: 'chassis', batteryNumber1: 'battery', chargerNumber: 'charger',
  batteryNumber2: 'second battery', bikeSerialNumber: 'serial', imeiNumber: 'IMEI',
};

/**
 * Staff add or correct the bike's numbers any time before the rider confirms pickup
 * (e.g. the tracker IMEI once it's fitted). The invoice shows the new numbers, the stock
 * register follows a chassis change, and the change is audited. Any open code is cancelled
 * so the rider checks the new numbers.
 */
export async function updateBikeNumbers(loanId: string, staffId: string, n: BikeNumbers) {
  const loan = await loadLoan(loanId);
  assertReady(loan);
  const next = {
    chassisNumber: n.chassisNumber.trim(), batteryNumber1: n.batteryNumber1.trim(), chargerNumber: n.chargerNumber.trim(),
    batteryNumber2: n.batteryNumber2?.trim() || null, bikeSerialNumber: n.bikeSerialNumber?.trim() || null, imeiNumber: n.imeiNumber?.trim() || null,
  };
  const changes = (Object.keys(next) as (keyof typeof next)[])
    .filter((k) => (loan[k] ?? null) !== next[k])
    .map((k) => `${LABELS[k]} ${loan[k] ?? '(none)'} → ${next[k] ?? '(none)'}`);
  if (!changes.length) return { changed: false, details: bikeDetails(loan) };

  await prisma.$transaction(async (tx) => {
    await tx.loan.update({ where: { id: loanId }, data: next });
    // Stock register: the old unit goes back, the new one is taken.
    if (loan.chassisNumber && loan.chassisNumber.toUpperCase() !== next.chassisNumber.toUpperCase()) {
      await tx.bikeUnit.updateMany({ where: { chassisNumber: loan.chassisNumber.toUpperCase(), status: 'allocated' }, data: { status: 'in_stock', notes: null } });
    }
    await tx.bikeUnit.updateMany({
      where: { chassisNumber: next.chassisNumber.toUpperCase(), status: 'in_stock' },
      data: { status: 'allocated', notes: `Allocated to application ${loanId.slice(0, 8)}` },
    });
    // The invoice shows the bike being handed over.
    const inv = await tx.invoice.findUnique({ where: { loanId }, select: { id: true, snapshot: true, voidedAt: true } });
    if (inv && !inv.voidedAt && inv.snapshot && typeof inv.snapshot === 'object') {
      const snap = inv.snapshot as Record<string, unknown>;
      await tx.invoice.update({ where: { id: inv.id }, data: { snapshot: { ...snap, hardware: { ...(snap.hardware as object ?? {}), ...next } } } });
    }
    await tx.systemConfig.deleteMany({ where: { key: OPEN_PREFIX + loanId } });
    await tx.auditLog.create({
      data: { userId: staffId, action: 'bike_numbers_updated', resource: 'loan', resourceId: loanId, details: `Bike numbers changed before handover: ${changes.join('; ')}.` },
    });
  });
  const updated = await loadLoan(loanId);
  return { changed: true, details: bikeDetails(updated!) };
}
