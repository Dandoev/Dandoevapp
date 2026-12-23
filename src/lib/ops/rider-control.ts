// ============================================================
// What a rider may do to their own bike (owner's decision, Dec 2026, relaxing BRD BIKE-02):
// lock and unlock it, make it beep, switch its alarm sound, choose its riding mode, and
// report it stolen. The rules that never bend:
//   - a moving bike is never locked: the gateway waits for a fresh reading of 0 km/h (BIKE-04)
//   - a rider can't undo a lock staff asked for, or unlock a bike reported stolen
//   - nothing is shown as done until the bike confirms it (BIKE-05)
// ============================================================
import prisma from '../prisma';
import { connectionOf, currentRiderOf, MODE_NAMES, openIncident } from './common';
import { getOpsSettings, type OpsSettings } from './settings';
import { alertRider } from './rider-push';

export class RiderControlError extends Error {
  constructor(message: string, public status: number, public code: string) {
    super(message);
  }
}

export const OPEN_COMMAND = ['requested', 'waiting_to_stop', 'sent', 'acknowledged'];
export const AUTO_LOCK_CHOICES = [0, 5, 10, 15, 30];
/** The rider is standing at the bike: if it hasn't happened in two minutes, say so. */
const RIDER_EXPIRY_MS = 2 * 60_000;
const KINDS = ['lock', 'unlock', 'locate', 'alarm', 'mode'] as const;
type Kind = (typeof KINDS)[number];

export interface ControlState {
  locked: boolean | null; staffHold: boolean; lostAt: Date | null;
  speedKmh: number | null; speedAt: Date | null; lastSeenAt: Date | null;
}

/** Why the rider can't do this now, or null if they can. */
export function controlBlock(kind: Kind, d: ControlState, now = Date.now()): { code: string; message: string } | null {
  if (connectionOf(d.lastSeenAt, now) !== 'live') {
    return { code: 'offline', message: "Your bike isn't online right now, so it can't get this. Move it into the open and try again, or call DandoEv." };
  }
  const moving = !!d.speedKmh && !!d.speedAt && now - d.speedAt.getTime() < 60_000;
  if (kind === 'lock') {
    if (d.locked) return { code: 'already_locked', message: 'Your bike is already locked.' };
    if (moving) return { code: 'moving', message: 'Stop the bike first, then lock it.' };
  }
  if (kind === 'unlock') {
    if (d.staffHold) return { code: 'staff_hold', message: 'DandoEv locked this bike. Call support to have it unlocked.' };
    if (d.lostAt) return { code: 'lost', message: 'This bike is reported stolen. Call DandoEv to have it unlocked.' };
    if (d.locked === false) return { code: 'already_unlocked', message: 'Your bike is already unlocked.' };
  }
  if (kind === 'mode') {
    if (d.locked) return { code: 'locked', message: 'Unlock your bike to change its mode.' };
    if (moving) return { code: 'moving', message: 'Stop the bike first, then change its mode.' };
  }
  return null;
}

/** Minutes parked before the bike locks itself; 0 = never. The rider's choice wins over the fleet default. */
export function autoLockMinutes(own: number | null, bike: OpsSettings['bike']): number {
  return own ?? (bike.standbyAutoLock ? bike.autoLockMin : 0);
}

const FAILED: Record<string, string> = {
  lock: "Your bike didn't confirm it locked. Check it before you walk away.",
  unlock: "Your bike didn't confirm it unlocked. Try again, or call DandoEv.",
  locate: "Your bike didn't answer. Try again in a moment.",
  alarm: "Your bike didn't confirm the change. Try again in a moment.",
  mode: "Your bike didn't confirm the change. Try again in a moment.",
};

/** A command as the rider sees it: working on it, done, or didn't happen and why. */
export function commandView(c: { id: string; kind: string; status: string; value: number | null }) {
  const state = c.status === 'confirmed' ? 'done' : OPEN_COMMAND.includes(c.status) ? 'pending' : 'failed';
  return {
    id: c.id, kind: c.kind, value: c.value, state,
    message: state === 'failed'
      ? (c.status === 'cancelled' ? 'DandoEv stopped this request.' : FAILED[c.kind] ?? 'That didn’t work. Try again.')
      : state === 'pending' && c.status === 'waiting_to_stop' ? 'Checking the bike is standing still' : null,
  };
}

export async function requestRiderCommand(userId: string, bikeUnitId: string, b: { kind?: unknown; value?: unknown }) {
  const kind = b.kind as Kind;
  if (!KINDS.includes(kind)) throw new RiderControlError('Unknown request', 400, 'unknown');
  let value: number | null = null;
  if (kind === 'alarm') value = b.value === 1 || b.value === true ? 1 : 0;
  if (kind === 'mode') {
    value = Number(b.value);
    if (![1, 2, 3].includes(value)) throw new RiderControlError('Choose Low, Medium or High.', 400, 'unknown');
  }
  const command = await prisma.$transaction(async (tx) => {
    // One at a time per bike: two taps, or a tap and a staff lock, can't cross.
    await tx.$queryRaw`SELECT id FROM ops_devices WHERE "bikeUnitId" = ${bikeUnitId} FOR UPDATE`;
    const d = await tx.opsDevice.findUnique({ where: { bikeUnitId } });
    if (!d) throw new RiderControlError('This bike has no tracker fitted, so it can’t be controlled from the app.', 409, 'no_device');
    const family = kind === 'lock' || kind === 'unlock' ? ['lock', 'unlock'] : [kind];
    const open = await tx.opsDeviceCommand.findFirst({ where: { deviceId: d.id, kind: { in: family }, status: { in: OPEN_COMMAND } }, orderBy: { requestedAt: 'desc' } });
    if (open && open.source === 'staff' && family.length > 1) throw new RiderControlError('DandoEv is working on this bike’s lock. Call support if you need it.', 409, 'staff_busy');
    if (open && open.kind === kind && open.value === value) return open;
    const block = controlBlock(kind, d);
    if (block) throw new RiderControlError(block.message, 409, block.code);
    if (open) throw new RiderControlError('Your bike is still working on the last request. Give it a moment.', 409, 'busy');
    return tx.opsDeviceCommand.create({
      data: { deviceId: d.id, kind, value, source: 'rider', reason: 'Rider app', requestedBy: userId, expiresAt: new Date(Date.now() + RIDER_EXPIRY_MS) },
    });
  });
  if (kind === 'lock' || kind === 'unlock') {
    await prisma.auditLog.create({ data: { userId, action: `rider_command_${kind}`, resource: 'ops_device', resourceId: command.deviceId, details: `${kind} asked for in the rider app` } });
  }
  return commandView(command);
}

export async function riderCommand(userId: string, id: string) {
  const c = await prisma.opsDeviceCommand.findUnique({ where: { id } });
  return c && c.source === 'rider' && c.requestedBy === userId ? commandView(c) : null;
}

const ALARM_TITLE: Record<number, string> = {
  1: 'Moved while locked', 2: 'Fall detected', 3: 'Tracker removed', 4: 'Battery low', 6: 'Lifted up', 7: 'Tracker reconnected',
};

export async function riderSecurity(userId: string, bikeUnitId: string) {
  const [d, s, alarms, cards] = await Promise.all([
    prisma.opsDevice.findUnique({ where: { bikeUnitId } }),
    getOpsSettings(),
    prisma.opsBikeAlarm.findMany({ where: { bikeUnitId, code: { not: 4 } }, orderBy: { at: 'desc' }, take: 30 }),
    prisma.opsNfcCard.findMany({ where: { bikeUnitId, active: true }, orderBy: { createdAt: 'asc' } }),
  ]);
  if (!d) return { hasDevice: false, alarms: [], cards: [] };
  const pending = await prisma.opsDeviceCommand.findFirst({ where: { deviceId: d.id, source: 'rider', requestedBy: userId, kind: { in: ['lock', 'unlock'] }, value: null, status: { in: OPEN_COMMAND } }, orderBy: { requestedAt: 'desc' } });
  // Only what the current rider lived through: not the last owner's alarms.
  const since = (await currentRiderOf(bikeUnitId))?.issuedAt ?? new Date(0);
  return {
    hasDevice: true,
    connection: connectionOf(d.lastSeenAt), lastSeenAt: d.lastSeenAt?.toISOString() ?? null,
    locked: d.locked ?? false, lockedBy: d.staffHold ? 'staff' : d.lockedBy,
    lockBlock: controlBlock(d.locked ? 'unlock' : 'lock', d),
    pending: pending ? commandView(pending) : null,
    alarmOn: d.alarmOn,
    autoLockMin: autoLockMinutes(d.autoLockMin, s.bike), autoLockChoices: AUTO_LOCK_CHOICES,
    stolenAt: d.lostAt?.toISOString() ?? null,
    position: d.lat != null && d.lng != null ? { lat: d.lat, lng: d.lng, at: (d.fixAt ?? d.lastSeenAt ?? new Date()).toISOString() } : null,
    cards: cards.map((c) => ({ id: c.id, label: c.label, ending: c.number.slice(-4), lastUsedAt: c.lastUsedAt?.toISOString() ?? null })),
    alarms: alarms.filter((a) => a.at >= since).map((a) => ({
      id: a.id, title: ALARM_TITLE[a.code] ?? 'Alarm', at: a.at.toISOString(), falseAlarm: a.falseAlarm,
      canDismiss: !a.answeredAt && [1, 2, 6].includes(a.code),
    })),
  };
}

export async function setAutoLock(userId: string, bikeUnitId: string, minutes: unknown) {
  const min = Number(minutes);
  if (!AUTO_LOCK_CHOICES.includes(min)) throw new RiderControlError('Choose one of the times listed.', 400, 'unknown');
  const r = await prisma.opsDevice.updateMany({ where: { bikeUnitId }, data: { autoLockMin: min } });
  if (!r.count) throw new RiderControlError('This bike has no tracker fitted.', 409, 'no_device');
  await prisma.auditLog.create({ data: { userId, action: 'rider_auto_lock', resource: 'bike_unit', resourceId: bikeUnitId, details: min ? `Locks after ${min} min parked` : 'Off' } });
}

/** "It was me": the alarm stays in the history, and staff needn't chase it. */
export async function dismissAlarm(userId: string, bikeUnitId: string, id: string) {
  const a = await prisma.opsBikeAlarm.findUnique({ where: { id } });
  if (!a || a.bikeUnitId !== bikeUnitId) throw new RiderControlError('Alarm not found', 404, 'not_found');
  await prisma.opsBikeAlarm.update({ where: { id }, data: { falseAlarm: true, answeredAt: new Date() } });
  // Close staff's incident only if every movement alarm behind it has been explained.
  const incident = await prisma.opsIncident.findFirst({ where: { kind: 'bike_alarm', assetId: bikeUnitId, status: 'open' } });
  if (!incident) return;
  const unexplained = await prisma.opsBikeAlarm.count({ where: { bikeUnitId, at: { gte: new Date(incident.createdAt.getTime() - 60_000) }, answeredAt: null, code: { notIn: [4, 7] } } });
  if (!unexplained) await prisma.opsIncident.update({ where: { id: incident.id }, data: { status: 'closed', closedAt: new Date(), closedBy: userId, details: 'The rider said it was them.' } });
}

/**
 * Reported stolen: staff get a high-priority incident, the bike is marked lost and asked for
 * its position, and it locks once it has properly stopped. Only staff can clear it.
 */
export async function reportStolen(userId: string, bikeUnitId: string, note: unknown) {
  const text = typeof note === 'string' ? note.trim().slice(0, 300) : '';
  const settings = await getOpsSettings();
  const d = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM ops_devices WHERE "bikeUnitId" = ${bikeUnitId} FOR UPDATE`;
    const dev = await tx.opsDevice.findUnique({ where: { bikeUnitId } });
    if (!dev || dev.lostAt) return dev;
    await tx.opsDevice.update({ where: { id: dev.id }, data: { lostAt: new Date() } });
    await tx.opsDeviceCommand.updateMany({ where: { deviceId: dev.id, source: { not: 'staff' }, kind: { in: ['lock', 'unlock'] }, status: { in: OPEN_COMMAND } }, data: { status: 'cancelled', finishedAt: new Date(), result: 'Bike reported stolen' } });
    const expiresAt = new Date(Date.now() + 24 * 3600_000);
    const base = { deviceId: dev.id, source: 'rider', requestedBy: userId, reason: 'Reported stolen', expiresAt };
    await tx.opsDeviceCommand.create({ data: { ...base, kind: 'lost', value: 1 } });
    await tx.opsDeviceCommand.create({ data: { ...base, kind: 'position' } });
    const staffLock = await tx.opsDeviceCommand.findFirst({ where: { deviceId: dev.id, kind: { in: ['lock', 'unlock'] }, status: { in: OPEN_COMMAND } } });
    // value 1: wait the full safe-stop time, like a staff lock. The rider isn't standing beside it.
    if (!dev.locked && !staffLock) await tx.opsDeviceCommand.create({ data: { ...base, kind: 'lock', value: 1 } });
    return dev;
  });
  const [unit, user] = await Promise.all([
    prisma.bikeUnit.findUnique({ where: { id: bikeUnitId }, select: { chassisNumber: true } }),
    prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true } }),
  ]);
  await openIncident({
    severity: 'high', kind: 'reported_stolen', title: `Reported stolen: ${unit?.chassisNumber ?? 'bike'}`, assetType: 'bike', assetId: bikeUnitId,
    details: [
      `By ${`${user?.firstName ?? ''} ${user?.lastName ?? ''}`.trim() || 'the rider'}.`, text,
      d?.lat != null ? `Last seen at ${d.lat.toFixed(5)}, ${d.lng?.toFixed(5)}.` : 'No position known.',
      d ? `The bike locks once it has been still for ${settings.lock.stoppedForSec} s.` : 'No tracker fitted.',
    ].filter(Boolean).join(' '),
  });
  await prisma.auditLog.create({ data: { userId, action: 'rider_reported_stolen', resource: 'bike_unit', resourceId: bikeUnitId, details: text || 'Reported stolen in the rider app' } });
}

export async function riderLive(userId: string, bikeUnitId: string) {
  const [d, trip, s] = await Promise.all([
    prisma.opsDevice.findUnique({ where: { bikeUnitId }, include: { bikeUnit: { include: { bike: { select: { rangeKm: true } } } } } }),
    prisma.opsTrip.findFirst({ where: { bikeUnitId, userId, endedAt: null }, orderBy: { startedAt: 'desc' } }),
    getOpsSettings(),
  ]);
  const limits = { ...s.bike.speedLimits, ...((d?.speedLimits as object | null) ?? {}) } as OpsSettings['bike']['speedLimits'];
  const fresh = !!d?.speedAt && Date.now() - d.speedAt.getTime() < 60_000;
  const range = d?.bikeUnit?.bike.rangeKm;
  return {
    connection: connectionOf(d?.lastSeenAt), lastSeenAt: d?.lastSeenAt?.toISOString() ?? null,
    speedKmh: fresh && d?.speedKmh != null ? Math.round(d.speedKmh) : null,
    chargePercent: d?.chargePercent ?? null,
    rangeKm: d?.chargePercent != null && range ? Math.round((range * d.chargePercent) / 100) : null,
    locked: d?.locked ?? false,
    mode: d?.mode ?? null, modeName: d?.mode ? MODE_NAMES[d.mode] ?? null : null,
    modes: [1, 2, 3].map((id) => ({ id, name: MODE_NAMES[id], limitKmh: [limits.low, limits.medium, limits.high][id - 1] ?? null })),
    trip: trip ? {
      startedAt: trip.startedAt.toISOString(),
      minutes: Math.max(0, Math.round((Date.now() - trip.startedAt.getTime()) / 60_000)),
      km: d?.odometerKm != null && trip.startOdoKm != null ? Math.round(Math.max(0, d.odometerKm - trip.startOdoKm) * 10) / 10 : null,
      maxKmh: trip.maxKmh == null ? null : Math.round(trip.maxKmh),
    } : null,
  };
}

/**
 * Locks bikes left standing. Only when the rider (or the fleet default) asked for it, and only
 * for riders signed in to the app: nobody else could unlock it again (BRD BIKE-03).
 */
export async function sweepAutoLock(now = Date.now()) {
  const s = await getOpsSettings();
  const parked = await prisma.opsDevice.findMany({
    where: {
      bikeUnitId: { not: null }, locked: false, lostAt: null, speedKmh: 0, charging: { not: true },
      stoppedSince: { lt: new Date(now - 5 * 60_000) }, lastSeenAt: { gte: new Date(now - 5 * 60_000) },
      ...(s.bike.standbyAutoLock ? {} : { autoLockMin: { gt: 0 } }),
    },
  });
  for (const d of parked) {
    const min = autoLockMinutes(d.autoLockMin, s.bike);
    if (!min || now - d.stoppedSince!.getTime() < min * 60_000) continue;
    const rider = await currentRiderOf(d.bikeUnitId!);
    if (!rider || !(await prisma.opsRiderSession.count({ where: { userId: rider.userId, bikeUnitId: d.bikeUnitId!, revokedAt: null } }))) continue;
    // Something already under way, or tried since it stopped: leave it.
    const tried = await prisma.opsDeviceCommand.count({
      where: { deviceId: d.id, kind: { in: ['lock', 'unlock'] }, OR: [{ status: { in: OPEN_COMMAND } }, { requestedAt: { gte: new Date(Math.max(d.stoppedSince!.getTime(), now - min * 60_000)) } }] },
    });
    if (tried) continue;
    await prisma.opsDeviceCommand.create({ data: { deviceId: d.id, kind: 'lock', source: 'auto', reason: `Auto-lock after ${min} min parked`, requestedBy: 'system', expiresAt: new Date(now + RIDER_EXPIRY_MS) } });
  }
}

/** Who the bike says it was locked or unlocked by, told to the rider when it wasn't them just now. */
export async function tellRiderLock(bikeUnitId: string, locked: boolean, source: string) {
  if (source === 'rider' || source === 'card') return;
  const rider = await currentRiderOf(bikeUnitId);
  if (!rider?.userId) return;
  if (source === 'auto') {
    await alertRider({ userId: rider.userId, kind: 'security', title: 'Bike locked', body: 'It was left standing, so it locked itself. Unlock it in the app when you’re ready.' });
    return;
  }
  await alertRider(locked
    ? { userId: rider.userId, kind: 'security', title: 'Bike locked', body: 'DandoEv locked your bike remotely. Call support if you did not expect this.', action: 'call_support' }
    : { userId: rider.userId, kind: 'security', title: 'Bike unlocked', body: 'DandoEv unlocked your bike. You can ride again.' });
}
