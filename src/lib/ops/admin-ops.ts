// ============================================================
// Admin → Operations: data and actions behind the dashboard panels (BRD ADM-01–06).
// Every change is written to the audit log with the staff member and reason.
// ============================================================
import prisma from '../prisma';
import { Prisma } from '@prisma/client';
import { connectionOf, distanceM, hoursLabel, isOpenNow, MODE_NAMES, currentRiderOf } from './common';
import { getOpsSettings, saveOpsSetting, type OpsSettingKey, type OpsSettings } from './settings';
import { alertRider } from './rider-push';
import { cardNumber, releaseHold } from './omni';
import { addBatteryType, batteryType, blockBattery, openDoor, pushThresholdToAll, registerBatteries, switchDoor, syncYunku, yunkuLink } from './yunku-cabinets';
import { callbackToken, yunkuConfig, YunkuError } from './yunku';
import { publicUrl } from './urls';
import { serviceDue, SERVICE_TYPES } from './service';

export class OpsError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

const audit = (userId: string, action: string, resource: string, resourceId: string, details: string) =>
  prisma.auditLog.create({ data: { userId, action, resource, resourceId, details: details.slice(0, 1000) } });

const FINAL = ['confirmed', 'failed', 'expired', 'cancelled'];

// ---------------- Overview ----------------
export async function overview() {
  const now = Date.now();
  const since = new Date(now - 5 * 60_000);
  const dayStart = new Date(new Date(now + 3600_000).setUTCHours(0, 0, 0, 0) - 3600_000);
  const [bikes, online, locked, batteryGroups, swapsToday, swapsToFix, incidents, hazards, cabinets, waiting, openIncidents, hazardsToReview] = await Promise.all([
    prisma.opsDevice.count(),
    prisma.opsDevice.count({ where: { lastSeenAt: { gte: since } } }),
    prisma.opsDevice.count({ where: { locked: true } }),
    prisma.opsBattery.groupBy({ by: ['status'], _count: true }),
    prisma.opsSwap.count({ where: { startedAt: { gte: dayStart }, status: 'complete' } }),
    prisma.opsSwap.count({ where: { OR: [{ paymentStatus: 'failed' }, { status: 'failed', collectDoor: { not: null } }], completedAt: { gte: new Date(now - 7 * 86400_000) } } }),
    prisma.opsIncident.findMany({ where: { status: { not: 'closed' } }, orderBy: [{ severity: 'asc' }, { createdAt: 'desc' }], take: 8 }),
    prisma.opsHazard.findMany({ where: { status: 'review' }, orderBy: { createdAt: 'desc' }, take: 5 }),
    prisma.opsCabinet.findMany({ include: { doorList: true }, orderBy: { name: 'asc' } }),
    prisma.opsDeviceCommand.findMany({ where: { status: 'waiting_to_stop' }, include: { device: { include: { bikeUnit: true } } }, take: 5 }),
    // The lists above only hold the first few.
    prisma.opsIncident.count({ where: { status: { not: 'closed' } } }),
    prisma.opsHazard.count({ where: { status: 'review' } }),
  ]);
  const devices = await prisma.opsDevice.findMany({ where: { lat: { not: null } }, select: { lat: true, lng: true, lastSeenAt: true, bikeUnitId: true, locked: true, chargePercent: true, bikeUnit: { select: { chassisNumber: true } } } });
  const zones = await prisma.opsGeofence.findMany({ where: { active: true }, select: { name: true, lat: true, lng: true, radiusM: true, kind: true } });
  const b = Object.fromEntries(batteryGroups.map((g) => [g.status, g._count]));
  return {
    kpis: {
      bikes, online, offline: bikes - online, locked,
      batteriesReady: b.ready ?? 0, batteriesCharging: b.charging ?? 0, batteriesQuarantined: b.quarantined ?? 0,
      swapsToday, swapsToFix, openIncidents, hazardsToReview,
    },
    attention: [
      ...hazards.map((h) => ({ kind: 'hazard', id: h.id, severity: 'medium', title: `Road report: ${h.type.replace('_', ' ')}`, details: h.note ?? 'No note', at: h.createdAt })),
      ...waiting.map((c) => ({ kind: 'command', id: c.id, severity: 'high', title: `Lock on ${c.device.bikeUnit?.chassisNumber ?? c.device.imei} waiting for the bike to stop`, details: c.reason, at: c.requestedAt })),
      ...incidents.map((i) => ({ kind: 'incident', id: i.id, severity: i.severity, title: i.title, details: i.details, at: i.createdAt })),
    ],
    cabinets: cabinets.map((c) => ({
      id: c.id, code: c.code, name: c.name, online: c.online, lastSeenAt: c.lastSeenAt,
      ready: c.doorList.filter((d) => d.state === 1 && d.batterySerial && !d.outOfService).length,
      charging: c.doorList.filter((d) => d.state === 0).length,
      empty: c.doorList.filter((d) => d.state === 2 && !d.outOfService).length,
      fault: c.doorList.filter((d) => d.state === 3 || d.outOfService).length,
    })),
    map: {
      bikes: devices.map((d) => ({ lat: d.lat!, lng: d.lng!, online: connectionOf(d.lastSeenAt) === 'live', chassis: d.bikeUnit?.chassisNumber ?? null, locked: d.locked, charge: d.chargePercent, at: d.lastSeenAt })),
      cabinets: cabinets.map((c) => ({ lat: c.lat, lng: c.lng, name: c.name, online: c.online })),
      zones,
      hazards: (await prisma.opsHazard.findMany({ where: { status: { in: ['review', 'active'] } }, select: { lat: true, lng: true, status: true } })),
    },
  };
}

// ---------------- Bikes & devices ----------------
export async function listBikes(q: string, filter: string) {
  const units = await prisma.bikeUnit.findMany({
    where: {
      status: { in: ['allocated', 'in_stock', 'repossessed'] },
      ...(q ? { OR: [{ chassisNumber: { contains: q.toUpperCase() } }, { opsDevice: { imei: { contains: q } } }] } : {}),
    },
    include: { bike: { select: { name: true } }, opsDevice: true, receipts: { where: { status: 'issued' }, orderBy: { issuedAt: 'desc' }, take: 1, include: { user: { select: { firstName: true, lastName: true, phone: true } } } } },
    orderBy: { updatedAt: 'desc' },
    take: 300,
  });
  const rows = units.map((u) => {
    const d = u.opsDevice, r = u.receipts[0];
    return {
      bikeUnitId: u.id, chassis: u.chassisNumber, model: u.bike.name, unitStatus: u.status,
      rider: r ? `${r.user.firstName} ${r.user.lastName ?? ''}`.trim() : null,
      device: d ? { imei: d.imei, connection: connectionOf(d.lastSeenAt), lastSeenAt: d.lastSeenAt, speedKmh: d.speedKmh } : null,
      locked: d?.locked ?? null, chargePercent: d?.chargePercent ?? null,
      position: d?.lat != null ? { lat: d.lat, lng: d.lng, at: d.fixAt } : null,
    };
  });
  const f = {
    online: (x: (typeof rows)[number]) => x.device?.connection === 'live',
    offline: (x: (typeof rows)[number]) => !!x.device && x.device.connection !== 'live',
    locked: (x: (typeof rows)[number]) => x.locked === true,
    low: (x: (typeof rows)[number]) => (x.chargePercent ?? 100) < 20,
    no_device: (x: (typeof rows)[number]) => !x.device,
    unassigned: (x: (typeof rows)[number]) => !x.rider,
  } as Record<string, (x: (typeof rows)[number]) => boolean>;
  const counts = Object.fromEntries(Object.entries(f).map(([k, fn]) => [k, rows.filter(fn).length]));
  return { counts: { all: rows.length, ...counts }, bikes: f[filter] ? rows.filter(f[filter]) : rows };
}

export async function bikeDetail(bikeUnitId: string) {
  const u = await prisma.bikeUnit.findUnique({ where: { id: bikeUnitId }, include: { bike: true, opsDevice: { include: { commands: { orderBy: { requestedAt: 'desc' }, take: 20 } } } } });
  if (!u) throw new OpsError('Bike not found', 404);
  const rider = await currentRiderOf(u.id);
  const user = rider ? await prisma.user.findUnique({ where: { id: rider.userId }, select: { id: true, firstName: true, lastName: true, phone: true } }) : null;
  const sessions = rider ? await prisma.opsRiderSession.count({ where: { userId: rider.userId, bikeUnitId: u.id, revokedAt: null } }) : 0;
  const d = u.opsDevice;
  const trips = await prisma.opsTrip.findMany({ where: { bikeUnitId: u.id }, orderBy: { startedAt: 'desc' }, take: 8 });
  const incidents = await prisma.opsIncident.findMany({ where: { assetType: 'bike', assetId: u.id }, orderBy: { createdAt: 'desc' }, take: 10 });
  const pack = await prisma.opsBattery.findFirst({ where: { bikeUnitId: u.id } });
  const [cards, alarms, check, services, settings] = await Promise.all([
    prisma.opsNfcCard.findMany({ where: { bikeUnitId: u.id, active: true }, orderBy: { createdAt: 'asc' } }),
    prisma.opsBikeAlarm.findMany({ where: { bikeUnitId: u.id }, orderBy: { at: 'desc' }, take: 10 }),
    prisma.opsBikeCheck.findFirst({ where: { bikeUnitId: u.id }, orderBy: { at: 'desc' } }),
    prisma.opsService.findMany({ where: { bikeUnitId: u.id, status: { not: 'cancelled' } }, orderBy: { createdAt: 'desc' }, take: 10 }),
    getOpsSettings(),
  ]);
  const lastRoutine = await prisma.opsService.findFirst({ where: { bikeUnitId: u.id, status: 'done', type: 'routine' }, orderBy: { completedAt: 'desc' } });
  const servicedAt = lastRoutine?.completedAt ?? rider?.issuedAt;
  return {
    cards: cards.map((c) => ({ id: c.id, label: c.label, ending: c.number.slice(-4), lastUsedAt: c.lastUsedAt })),
    alarms, check, services: services.map((x) => ({ ...x, cost: x.cost == null ? null : Number(x.cost) })),
    due: servicedAt ? serviceDue(d?.odometerKm ?? null, { km: lastRoutine?.odometerKm ?? 0, at: servicedAt }, settings.service) : null,
    bikeUnitId: u.id, chassis: u.chassisNumber, model: u.bike.name, unitStatus: u.status,
    rider: user ? { id: user.id, name: `${user.firstName} ${user.lastName ?? ''}`.trim(), phone: user.phone ? `+234 ••• ${user.phone.slice(-4)}` : null, since: rider!.issuedAt, receiptType: rider!.type, appSignedIn: sessions > 0 } : null,
    battery: pack ? { serial: pack.serial, soc: pack.soc } : null,
    device: d ? {
      id: d.id, imei: d.imei, iccid: d.iccid, bleMac: d.bleMac, firmware: d.firmware,
      connection: connectionOf(d.lastSeenAt), lastSeenAt: d.lastSeenAt, locked: d.locked, lockedBy: d.lockedBy, staffHold: d.staffHold, alarmOn: d.alarmOn, autoLockMin: d.autoLockMin, lostAt: d.lostAt, chargePercent: d.chargePercent, charging: d.charging,
      speedKmh: d.speedKmh, mode: d.mode, modeName: d.mode ? MODE_NAMES[d.mode] : null, odometerKm: d.odometerKm, tripKm: d.tripKm,
      batteryVolts: d.batteryVolts, iotVolts: d.iotVolts, signal: d.signal,
      position: d.lat != null ? { lat: d.lat, lng: d.lng, at: d.fixAt, satellites: d.satellites, hdop: d.hdop } : null,
      lastFault: d.lastFault, lastAlarm: d.lastAlarm, lastAlarmAt: d.lastAlarmAt, speedLimits: d.speedLimits,
      commands: d.commands,
    } : null,
    trips, incidents,
  };
}

export async function attachDevice(staffId: string, b: { imei?: string; chassis?: string; iccid?: string; bleMac?: string }) {
  const imei = (b.imei ?? '').trim();
  if (!/^\d{15}$/.test(imei)) throw new OpsError('IMEI is 15 digits.');
  const unit = await prisma.bikeUnit.findUnique({ where: { chassisNumber: (b.chassis ?? '').trim().toUpperCase() } });
  if (!unit) throw new OpsError('No bike with that chassis number in inventory.', 404);
  const clash = await prisma.opsDevice.findFirst({ where: { bikeUnitId: unit.id, imei: { not: imei } } });
  if (clash) throw new OpsError(`This bike already has device ${clash.imei}. Remove it first.`, 409);
  const d = await prisma.opsDevice.upsert({
    where: { imei },
    create: { imei, bikeUnitId: unit.id, iccid: b.iccid || null, bleMac: b.bleMac || null },
    update: { bikeUnitId: unit.id, iccid: b.iccid || undefined, bleMac: b.bleMac || undefined },
  });
  await audit(staffId, 'ops_device_attached', 'bike_unit', unit.id, `Device ${imei} fitted to ${unit.chassisNumber}`);
  return d;
}

export async function requestBikeCommand(staffId: string, bikeUnitId: string, b: { kind?: string; reason?: string; note?: string }) {
  const kind = b.kind ?? '';
  if (!['lock', 'unlock', 'position', 'locate'].includes(kind)) throw new OpsError('Unknown command');
  if ((kind === 'lock' || kind === 'unlock') && !(b.reason ?? '').trim()) throw new OpsError('Give a reason for locking or unlocking.');
  const d = await prisma.opsDevice.findUnique({ where: { bikeUnitId } });
  if (!d) throw new OpsError('This bike has no device fitted.', 409);
  const s = await getOpsSettings();
  if (kind === 'lock' || kind === 'unlock') {
    const open = await prisma.opsDeviceCommand.findFirst({ where: { deviceId: d.id, source: 'staff', kind: { in: ['lock', 'unlock'] }, status: { notIn: FINAL } } });
    if (open) throw new OpsError(`A ${open.kind} command is already in progress. Withdraw it first.`, 409);
    // From here the rider can't unlock. Set first, then stop anything they had under way.
    if (kind === 'lock') await prisma.opsDevice.update({ where: { id: d.id }, data: { staffHold: true } });
    await prisma.opsDeviceCommand.updateMany({ where: { deviceId: d.id, source: { not: 'staff' }, kind: { in: ['lock', 'unlock'] }, status: { notIn: FINAL } }, data: { status: 'cancelled', finishedAt: new Date(), result: 'Replaced by a staff command' } });
    const now = await prisma.opsDevice.findUnique({ where: { id: d.id }, select: { locked: true } });
    if (kind === 'lock' && now?.locked) {
      // Already locked by the rider: nothing to send, it just stops being theirs to unlock.
      await prisma.opsDevice.update({ where: { id: d.id }, data: { lockedBy: 'staff' } });
      const held = await prisma.opsDeviceCommand.create({ data: { deviceId: d.id, kind, reason: b.reason!.trim(), note: b.note?.trim() || null, requestedBy: staffId, status: 'confirmed', result: 'Already locked; now held by DandoEv', finishedAt: new Date(), expiresAt: new Date() } });
      await audit(staffId, 'ops_command_lock', 'ops_device', d.id, `Held locked: ${held.reason}`);
      return held;
    }
  }
  const c = await prisma.opsDeviceCommand.create({
    data: { deviceId: d.id, kind, reason: (b.reason ?? '').trim() || kind, note: b.note?.trim() || null, requestedBy: staffId, expiresAt: new Date(Date.now() + s.lock.expiresAfterMin * 60_000) },
  });
  await audit(staffId, `ops_command_${kind}`, 'ops_device', d.id, `${kind} requested: ${c.reason}${c.note ? ` (${c.note})` : ''}`);
  return c;
}

export async function cancelCommand(staffId: string, id: string) {
  const c = await prisma.opsDeviceCommand.findUnique({ where: { id } });
  if (!c) throw new OpsError('Command not found', 404);
  if (FINAL.includes(c.status)) throw new OpsError('This command has already finished.', 409);
  await prisma.opsDeviceCommand.update({ where: { id }, data: { status: 'cancelled', finishedAt: new Date(), result: 'Withdrawn by staff' } });
  if (c.kind === 'lock' && c.source === 'staff') await releaseHold(c.deviceId);
  await audit(staffId, 'ops_command_cancelled', 'ops_device_command', id, `${c.kind} withdrawn`);
}

// ---------------- Recovered bikes and NFC cards ----------------
/** The bike is back: clears the stolen report, its pending lock, and the mark on the bike. */
export async function markRecovered(staffId: string, bikeUnitId: string, reason: string) {
  if (!reason.trim()) throw new OpsError('Say how it was recovered.');
  const d = await prisma.opsDevice.findUnique({ where: { bikeUnitId } });
  if (!d?.lostAt) throw new OpsError('This bike is not reported stolen.', 409);
  await prisma.$transaction([
    prisma.opsDeviceCommand.updateMany({ where: { deviceId: d.id, reason: 'Reported stolen', status: { notIn: FINAL } }, data: { status: 'cancelled', finishedAt: new Date(), result: 'Bike recovered' } }),
    prisma.opsDevice.update({ where: { id: d.id }, data: { lostAt: null } }),
    prisma.opsDeviceCommand.create({ data: { deviceId: d.id, kind: 'lost', value: 0, reason: 'Bike recovered', requestedBy: staffId, expiresAt: new Date(Date.now() + 24 * 3600_000) } }),
    prisma.opsIncident.updateMany({ where: { kind: 'reported_stolen', assetId: bikeUnitId, status: { not: 'closed' } }, data: { status: 'closed', closedAt: new Date(), closedBy: staffId } }),
  ]);
  await audit(staffId, 'ops_bike_recovered', 'bike_unit', bikeUnitId, reason.trim());
  const rider = await currentRiderOf(bikeUnitId);
  if (rider) await alertRider({ userId: rider.userId, kind: 'security', title: 'Stolen report cleared', body: 'DandoEv has cleared the stolen report on your bike. You can use it again.' });
}

export async function addCard(staffId: string, bikeUnitId: string, b: { number?: string; label?: string }) {
  const number = cardNumber(b.number ?? '');
  if (!number) throw new OpsError('Enter the card number: 8 to 16 characters, 0–9 and A–F.');
  const label = (b.label ?? '').trim().slice(0, 40) || 'Card';
  const unit = await prisma.bikeUnit.findUnique({ where: { id: bikeUnitId }, select: { chassisNumber: true } });
  if (!unit) throw new OpsError('Bike not found', 404);
  const existing = await prisma.opsNfcCard.findUnique({ where: { number } });
  if (existing?.active) throw new OpsError(existing.bikeUnitId === bikeUnitId ? 'This card already opens this bike.' : 'This card opens another bike. Remove it there first.', 409);
  await prisma.opsNfcCard.upsert({ where: { number }, create: { number, bikeUnitId, label, addedBy: staffId }, update: { bikeUnitId, label, active: true, addedBy: staffId, createdAt: new Date(), lastUsedAt: null } });
  await audit(staffId, 'ops_nfc_card_added', 'bike_unit', bikeUnitId, `Card ending ${number.slice(-4)} (${label}) opens ${unit.chassisNumber}`);
}

export async function removeCard(staffId: string, id: string) {
  const c = await prisma.opsNfcCard.findUnique({ where: { id } });
  if (!c) throw new OpsError('Card not found', 404);
  await prisma.opsNfcCard.update({ where: { id }, data: { active: false } });
  await audit(staffId, 'ops_nfc_card_removed', 'bike_unit', c.bikeUnitId, `Card ending ${c.number.slice(-4)} (${c.label})`);
}

// ---------------- Service ----------------
const when = (d: Date) => d.toLocaleString('en-NG', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const amount = (v: unknown, what: string) => {
  if (v == null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new OpsError(`Enter a valid ${what}.`);
  return n;
};

export async function serviceAction(staffId: string, id: string, b: { action?: string; scheduledAt?: string; place?: string; workDone?: string; cost?: unknown; odometerKm?: unknown; reason?: string }) {
  const x = await prisma.opsService.findUnique({ where: { id } });
  if (!x) throw new OpsError('Service not found', 404);
  if (x.status === 'done' || x.status === 'cancelled') throw new OpsError('This service is already closed.', 409);
  const rider = x.userId ?? (await currentRiderOf(x.bikeUnitId))?.userId;
  if (b.action === 'book') {
    const at = new Date(b.scheduledAt ?? '');
    if (Number.isNaN(at.getTime()) || at.getTime() < Date.now()) throw new OpsError('Choose a date and time ahead.');
    const place = b.place?.trim() || (await getOpsSettings()).service.place;
    if (!place) throw new OpsError('Say where the rider should bring the bike.');
    await prisma.opsService.update({ where: { id }, data: { status: 'booked', scheduledAt: at, place } });
    if (rider) await alertRider({ userId: rider, kind: 'service', title: 'Service booked', body: `${when(at)} at ${place}.`, action: 'open_service' });
  } else if (b.action === 'done') {
    await finishService(x.bikeUnitId, { workDone: b.workDone, cost: b.cost, odometerKm: b.odometerKm }, (data) => prisma.opsService.update({ where: { id }, data }));
    if (rider) await alertRider({ userId: rider, kind: 'service', title: 'Service done', body: 'See what was done and what it cost under Service & Maintenance.', action: 'open_service' });
  } else if (b.action === 'cancel') {
    if (!b.reason?.trim()) throw new OpsError('Give a reason.');
    await prisma.opsService.update({ where: { id }, data: { status: 'cancelled' } });
    if (rider) await alertRider({ userId: rider, kind: 'service', title: 'Service cancelled', body: b.reason.trim(), action: 'open_service' });
  } else throw new OpsError('Unknown action');
  await audit(staffId, `ops_service_${b.action}`, 'ops_service', id, b.reason?.trim() || b.workDone?.trim() || x.type);
}

async function finishService(bikeUnitId: string, b: { workDone?: string; cost?: unknown; odometerKm?: unknown; completedAt?: Date }, save: (data: { status: string; completedAt: Date; workDone: string; cost: number | null; odometerKm: number | null }) => Promise<unknown>) {
  const workDone = (b.workDone ?? '').trim().slice(0, 500);
  if (!workDone) throw new OpsError('Say what was done. The rider sees this.');
  const d = await prisma.opsDevice.findUnique({ where: { bikeUnitId }, select: { odometerKm: true } });
  await save({ status: 'done', completedAt: b.completedAt ?? new Date(), workDone, cost: amount(b.cost, 'cost'), odometerKm: amount(b.odometerKm, 'distance') ?? d?.odometerKm ?? null });
  if (!b.completedAt) await prisma.opsDevice.updateMany({ where: { bikeUnitId }, data: { lastFault: null, lastFaultAt: null } });
}

/** Work already done, e.g. before the app: puts it in the bike's history. */
export async function addServiceRecord(staffId: string, b: { chassis?: string; type?: string; workDone?: string; cost?: unknown; odometerKm?: unknown; completedOn?: string }) {
  const unit = await prisma.bikeUnit.findUnique({ where: { chassisNumber: (b.chassis ?? '').trim().toUpperCase() }, select: { id: true, chassisNumber: true } });
  if (!unit) throw new OpsError('No bike with that chassis number in inventory.', 404);
  const type = SERVICE_TYPES.find((t) => t === b.type);
  if (!type) throw new OpsError('Choose the kind of service.');
  const completedAt = new Date(`${b.completedOn ?? ''}T11:00:00Z`);
  if (Number.isNaN(completedAt.getTime()) || completedAt.getTime() > Date.now() + 86400_000) throw new OpsError('Choose the day it was done.');
  const rider = await currentRiderOf(unit.id);
  await finishService(unit.id, { ...b, completedAt }, (data) => prisma.opsService.create({ data: { ...data, bikeUnitId: unit.id, userId: rider?.userId, type, createdBy: staffId } }));
  await audit(staffId, 'ops_service_recorded', 'bike_unit', unit.id, `${type}: ${b.workDone?.trim()}`);
}

// ---------------- Batteries ----------------
export async function listBatteries(q: string, status: string) {
  const packs = await prisma.opsBattery.findMany({
    where: { ...(q ? { serial: { contains: q.toUpperCase() } } : {}), ...(status && status !== 'all' ? { status } : {}) },
    orderBy: { updatedAt: 'desc' }, take: 300,
  });
  const groups = await prisma.opsBattery.groupBy({ by: ['status'], _count: true });
  const cabinets = new Map((await prisma.opsCabinet.findMany({ select: { id: true, name: true } })).map((c) => [c.id, c.name]));
  const units = new Map((await prisma.bikeUnit.findMany({ where: { id: { in: packs.map((p) => p.bikeUnitId).filter((x): x is string => !!x) } }, select: { id: true, chassisNumber: true } })).map((u) => [u.id, u.chassisNumber]));
  const missing = await prisma.opsBattery.findMany({ where: { status: 'missing' }, take: 10 });
  return {
    counts: Object.fromEntries(groups.map((g) => [g.status, g._count])),
    toReconcile: missing.map((m) => ({ serial: m.serial, lastReadingAt: m.lastReadingAt })),
    batteries: packs.map((p) => ({
      serial: p.serial, status: p.status, soc: p.soc, soh: p.soh, cycles: p.cycles, tempCell: p.tempCell, flags: p.flags, lastReadingAt: p.lastReadingAt,
      custody: p.bikeUnitId ? `Bike ${units.get(p.bikeUnitId) ?? ''}` : p.cabinetId ? `${cabinets.get(p.cabinetId) ?? 'Cabinet'} · door ${p.door ?? '?'}` : '—',
    })),
  };
}

export async function batteryDetail(serial: string) {
  const p = await prisma.opsBattery.findUnique({ where: { serial } });
  if (!p) throw new OpsError('Battery not found', 404);
  const events = await prisma.opsBatteryEvent.findMany({ where: { batteryId: p.id }, orderBy: { at: 'desc' }, take: 40 });
  const s = await getOpsSettings();
  return { battery: p, events, limits: s.battery };
}

export async function upsertBattery(staffId: string, b: { serial?: string }) {
  const serial = (b.serial ?? '').trim().toUpperCase();
  if (serial.length < 4) throw new OpsError('Enter the pack serial.');
  let p = await prisma.opsBattery.upsert({ where: { serial }, create: { serial, status: 'in_transit' }, update: {} });
  // A pack a cabinet already reported (status 'unknown') becomes a fleet pack now.
  if (p.status === 'unknown') p = await prisma.opsBattery.update({ where: { id: p.id }, data: { status: p.cabinetId ? 'charging' : 'in_transit' } });
  await prisma.opsBatteryEvent.create({ data: { batteryId: p.id, kind: 'registered', source: 'staff', details: `Registered by staff` } });
  await audit(staffId, 'ops_battery_registered', 'ops_battery', p.id, serial);
  return p;
}

export async function batteryAction(staffId: string, serial: string, b: { action?: string; reason?: string }) {
  const p = await prisma.opsBattery.findUnique({ where: { serial } });
  if (!p) throw new OpsError('Battery not found', 404);
  const reason = (b.reason ?? '').trim();
  if (!reason) throw new OpsError('Give a reason.');
  const next = { quarantine: 'quarantined', release: p.cabinetId ? 'charging' : p.bikeUnitId ? 'in_bike' : 'in_transit', repair: 'repair', retire: 'retired', missing: 'missing' }[b.action ?? ''];
  if (!next) throw new OpsError('Unknown action');
  // On a Yunku cabinet, which picks batteries itself, the door is switched off (or on) first.
  if (b.action !== 'missing') await onYunku(() => blockBattery(serial, b.action !== 'release'));
  await prisma.opsBattery.update({ where: { serial }, data: { status: next, quarantineReason: next === 'quarantined' ? reason : null } });
  await prisma.opsBatteryEvent.create({ data: { batteryId: p.id, kind: b.action!, source: 'staff', details: reason } });
  await audit(staffId, `ops_battery_${b.action}`, 'ops_battery', p.id, `${serial}: ${reason}`);
}

// ---------------- Cabinets ----------------
export async function listCabinets() {
  const cabs = await prisma.opsCabinet.findMany({ include: { doorList: { orderBy: { number: 'asc' } } }, orderBy: { name: 'asc' } });
  return cabs.map((c) => ({ ...c, hours: hoursLabel(c.openFrom, c.openTo), openNow: isOpenNow(c.openFrom, c.openTo) }));
}

export async function cabinetDetail(id: string) {
  const c = await prisma.opsCabinet.findUnique({ where: { id }, include: { doorList: { orderBy: { number: 'asc' } } } });
  if (!c) throw new OpsError('Cabinet not found', 404);
  const packs = await prisma.opsBattery.findMany({ where: { serial: { in: c.doorList.map((d) => d.batterySerial).filter((x): x is string => !!x) } } });
  const commands = await prisma.opsCabinetCommand.findMany({ where: { cabinetId: id }, orderBy: { createdAt: 'desc' }, take: 15 });
  const swaps = await prisma.opsSwap.findMany({ where: { cabinetId: id }, orderBy: { startedAt: 'desc' }, take: 10 });
  return { cabinet: { ...c, hours: hoursLabel(c.openFrom, c.openTo) }, packs, commands, swaps };
}

export async function saveCabinet(staffId: string, id: string | null, b: Record<string, unknown>) {
  const data = {
    code: String(b.code ?? '').trim(), name: String(b.name ?? '').trim(), address: String(b.address ?? '').trim(),
    lat: Number(b.lat), lng: Number(b.lng), openFrom: String(b.openFrom ?? '06:00'), openTo: String(b.openTo ?? '22:00'),
    doors: Math.max(1, Math.min(48, Number(b.doors ?? 12))), simulated: !!b.simulated, maintenance: !!b.maintenance,
  };
  if (!id && await prisma.opsCabinet.findUnique({ where: { code: data.code }, select: { id: true } })) throw new OpsError('A station with this cabinet ID already exists.', 409);
  if (!data.code || !data.name || !Number.isFinite(data.lat) || !Number.isFinite(data.lng)) throw new OpsError('Code, name and location are required.');
  const c = id ? await prisma.opsCabinet.update({ where: { id }, data }) : await prisma.opsCabinet.create({ data: { ...data, online: data.simulated, lastSeenAt: data.simulated ? new Date() : null } });
  // Make sure every door exists.
  for (let n = 1; n <= c.doors; n++) {
    await prisma.opsCabinetDoor.upsert({ where: { cabinetId_number: { cabinetId: c.id, number: n } }, create: { cabinetId: c.id, number: n }, update: {} });
  }
  if (c.simulated && !id) await seedSimulatedCabinet(c.id, c.code, c.doors);
  await audit(staffId, id ? 'ops_cabinet_updated' : 'ops_cabinet_added', 'ops_cabinet', c.id, `${c.code} ${c.name}`);
  return c;
}

/** A test cabinet starts with charged packs in most doors and two empty doors. */
async function seedSimulatedCabinet(cabinetId: string, code: string, doors: number) {
  for (let n = 1; n <= doors; n++) {
    if (n === 5 || n === 12) continue;
    const serial = `SIM-${code}-${String(n).padStart(2, '0')}`;
    const soc = n % 4 === 3 ? 60 + n : 98;
    await prisma.opsBattery.upsert({ where: { serial }, create: { serial, status: soc >= 95 ? 'ready' : 'charging', cabinetId, door: n, soc, soh: 94, tempCell: 28, cycles: 40 + n, lastReadingAt: new Date() }, update: {} });
    await prisma.opsCabinetDoor.update({ where: { cabinetId_number: { cabinetId, number: n } }, data: { batterySerial: serial, state: soc >= 95 ? 1 : 0 } });
  }
}

export async function doorAction(staffId: string, cabinetId: string, door: number, b: { action?: string; reason?: string }) {
  const reason = (b.reason ?? '').trim();
  if (!reason) throw new OpsError('Give a reason.');
  const d = await prisma.opsCabinetDoor.findUnique({ where: { cabinetId_number: { cabinetId, number: door } } });
  if (!d) throw new OpsError('Door not found', 404);
  const cab = await prisma.opsCabinet.findUniqueOrThrow({ where: { id: cabinetId } });
  const yunku = cab.provider === 'yunku' && !cab.simulated;
  if (b.action === 'open' && yunku) {
    const cmd = await prisma.opsCabinetCommand.create({ data: { cabinetId, door, purpose: 'maintenance', reason, requestedBy: staffId, status: 'sent', sentAt: new Date() } });
    const end = (status: string, result: string) => prisma.opsCabinetCommand.update({ where: { id: cmd.id }, data: { status, result, finishedAt: new Date() } });
    try {
      await openDoor(cab.code, door);
    } catch (e) {
      await end('failed', (e as Error).message);
      throw new OpsError(`The door didn't open. ${(e as Error).message}`, 502);
    }
    await end('done', 'Accepted by the cabinet');
  } else if (b.action === 'open') {
    await prisma.opsCabinetCommand.create({ data: { cabinetId, door, purpose: 'maintenance', reason, requestedBy: staffId } });
  } else if (b.action === 'out_of_service' || b.action === 'in_service') {
    if (yunku) await onYunku(() => switchDoor(cab.code, door, b.action === 'in_service'));
    await prisma.opsCabinetDoor.update({ where: { id: d.id }, data: { outOfService: b.action === 'out_of_service' } });
  } else throw new OpsError('Unknown action');
  await audit(staffId, `ops_door_${b.action}`, 'ops_cabinet', cabinetId, `Door ${door}: ${reason}`);
}

// ---------------- Yunku link ----------------
/** Runs something on a Yunku cabinet; its refusal is shown to staff, and nothing is saved here. */
async function onYunku<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof YunkuError) throw new OpsError(`The cabinet didn't accept it. ${e.message}`, 502);
    throw e;
  }
}

export async function yunkuStatus() {
  const cfg = await yunkuConfig();
  if (!cfg) return { connected: false as const };
  const { swap } = await getOpsSettings();
  return {
    connected: true as const, lastSyncAt: yunkuLink.at, error: yunkuLink.error, cabinets: yunkuLink.cabinets,
    signed: !!cfg.publicKey, // Only needed for cabinets with a card reader; ours take QR codes only.
    cardTapUrl: swap.cardTap ? `${publicUrl()}/api/webhooks/yunku/card/${callbackToken(cfg.appKey, 'card')}` : null,
    publicAddress: /^https:/.test(publicUrl()),
  };
}

export async function yunkuAction(staffId: string, b: Record<string, unknown>) {
  if (!(await yunkuConfig())) throw new OpsError('Save the Yunku app ID and key in Admin → Integrations first.', 409);
  if (b.action === 'sync') {
    await syncYunku(true);
    if (yunkuLink.error) throw new OpsError(yunkuLink.error, 502);
    return yunkuStatus();
  }
  if (b.action === 'add_type') {
    const name = String(b.name ?? '').trim(), ah = Number(b.capacityAh), volts = Number(b.volts);
    if (!name || !Number.isInteger(ah) || ah < 1 || !Number.isInteger(volts) || volts < 1) throw new OpsError('Enter a name, and whole numbers for Ah and volts.');
    await onYunku(() => addBatteryType(name, ah, volts));
    await audit(staffId, 'ops_yunku_battery_type', 'ops_battery', name, `${ah} Ah, ${volts} V`);
    return {};
  }
  if (b.action === 'register') {
    const serials = [...new Set(String(b.serials ?? '').toUpperCase().split(/[\s,;]+/).filter(Boolean))], typeId = Number(b.typeId);
    if (!serials.length || serials.length > 200 || serials.some((x) => !/^[A-Z0-9_-]{4,64}$/.test(x))) throw new OpsError('Enter up to 200 battery serials, one per line.');
    if (!Number.isInteger(typeId) || typeId < 1) throw new OpsError('Enter the battery type ID shown in Yunku.');
    const refused = await onYunku(() => registerBatteries(serials, typeId));
    await audit(staffId, 'ops_yunku_batteries', 'ops_battery', String(typeId), `${serials.length - refused.length} registered${refused.length ? `; refused: ${refused.join(', ')}` : ''}`);
    return { registered: serials.length - refused.length, refused };
  }
  throw new OpsError('Unknown action');
}

/** Records which battery is on a bike. A Yunku cabinet only takes back the battery it knows the rider has. */
export async function fitBattery(staffId: string, bikeUnitId: string, b: { serial?: string }) {
  const serial = (b.serial ?? '').trim().toUpperCase();
  const unit = await prisma.bikeUnit.findUnique({ where: { id: bikeUnitId }, select: { chassisNumber: true } });
  if (!unit) throw new OpsError('Bike not found', 404);
  if (!/^[A-Z0-9_-]{4,64}$/.test(serial)) throw new OpsError('Enter the battery serial.');
  const p = await prisma.opsBattery.findUnique({ where: { serial } });
  if (p?.bikeUnitId && p.bikeUnitId !== bikeUnitId) throw new OpsError('This battery is on record on another bike. Check the serial.', 409);
  if (p?.cabinetId) throw new OpsError('This battery is in a cabinet. Take it out first.', 409);
  if (p && ['quarantined', 'repair', 'retired'].includes(p.status)) throw new OpsError(`This battery is marked ${p.status}. Release it first.`, 409);
  if (await prisma.opsSwap.count({ where: { bikeUnitId, status: { notIn: ['complete', 'failed'] } } })) throw new OpsError('A swap is under way for this bike. Wait for it to finish.', 409);
  const typeId = p?.providerTypeId ?? (await yunkuConfig() ? (await batteryType(serial).catch(() => null))?.id : null) ?? null;
  await prisma.$transaction([
    prisma.opsBattery.updateMany({ where: { bikeUnitId, serial: { not: serial } }, data: { bikeUnitId: null, status: 'in_transit' } }),
    prisma.opsBattery.upsert({ where: { serial }, create: { serial, status: 'in_bike', bikeUnitId, providerTypeId: typeId }, update: { status: 'in_bike', bikeUnitId, providerTypeId: typeId } }),
  ]);
  const saved = await prisma.opsBattery.findUniqueOrThrow({ where: { serial } });
  await prisma.opsBatteryEvent.create({ data: { batteryId: saved.id, kind: 'installed', toPlace: `bike:${bikeUnitId}`, source: 'staff' } });
  await audit(staffId, 'ops_battery_fitted', 'bike_unit', bikeUnitId, `${serial} on ${unit.chassisNumber}`);
  return { serial, registeredWithYunku: typeId != null };
}

// ---------------- Road reports ----------------
export async function listHazards(status: string) {
  const list = await prisma.opsHazard.findMany({ where: status && status !== 'all' ? { status } : {}, orderBy: { createdAt: 'desc' }, take: 100 });
  const counts = Object.fromEntries((await prisma.opsHazard.groupBy({ by: ['status'], _count: true })).map((g) => [g.status, g._count]));
  // Reports within 300 m of each other in the last hour are likely the same thing.
  return {
    counts,
    hazards: list.map((h) => ({
      ...h,
      similar: list.filter((o) => o.id !== h.id && o.type === h.type && Math.abs(o.createdAt.getTime() - h.createdAt.getTime()) < 3600_000 && distanceM(h.lat, h.lng, o.lat, o.lng) < 300).length,
    })),
  };
}

const TYPE_TITLE: Record<string, string> = { crash: 'Crash', obstruction: 'Obstruction', road_closed: 'Road closed', flooding: 'Flooding', other: 'Road hazard' };

export async function hazardAction(staffId: string, id: string, b: { action?: string; radiusM?: number; hours?: number }) {
  const h = await prisma.opsHazard.findUnique({ where: { id } });
  if (!h) throw new OpsError('Report not found', 404);
  const s = await getOpsSettings();
  const rule = s.road.rules[h.type] ?? s.road.rules.other;
  if (b.action === 'approve') {
    if (h.status !== 'review') throw new OpsError('Only reports waiting for review can be approved.', 409);
    const radiusM = Number(b.radiusM) || rule.radiusM;
    const hours = Number(b.hours) || rule.hours;
    // Alert riders whose bike was last seen inside the area: once each (ROAD-03).
    const devices = await prisma.opsDevice.findMany({ where: { lat: { not: null }, bikeUnitId: { not: null }, lastSeenAt: { gte: new Date(Date.now() - 6 * 3600_000) } } });
    let reach = 0;
    for (const d of devices) {
      if (distanceM(h.lat, h.lng, d.lat!, d.lng!) > radiusM) continue;
      const rider = await currentRiderOf(d.bikeUnitId!);
      if (!rider || rider.userId === h.userId) continue;
      await alertRider({ userId: rider.userId, hazardId: h.id, kind: 'road', title: `${TYPE_TITLE[h.type] ?? 'Hazard'} reported near you`, body: h.note || 'Take another route if you can.' });
      reach++;
    }
    await prisma.opsHazard.update({ where: { id }, data: { status: 'active', radiusM, expiresAt: new Date(Date.now() + hours * 3600_000), reach, reviewedBy: staffId, reviewedAt: new Date() } });
    await audit(staffId, 'ops_hazard_approved', 'ops_hazard', id, `${h.type}, ${radiusM} m, ${hours} h, alerted ${reach}`);
    return { reach };
  }
  const next = { reject: 'rejected', resolve: 'resolved' }[b.action ?? ''];
  if (b.action === 'extend') {
    await prisma.opsHazard.update({ where: { id }, data: { expiresAt: new Date((h.expiresAt?.getTime() ?? Date.now()) + 3600_000) } });
  } else if (next) {
    await prisma.opsHazard.update({ where: { id }, data: { status: next, reviewedBy: staffId, reviewedAt: new Date() } });
  } else throw new OpsError('Unknown action');
  await audit(staffId, `ops_hazard_${b.action}`, 'ops_hazard', id, h.type);
  return {};
}

// ---------------- Swaps & payments ----------------
export async function listSwaps(status: string) {
  const where = status === 'problems' ? { OR: [{ paymentStatus: 'failed' }, { status: 'failed' }] } : status && status !== 'all' ? { status } : {};
  const swaps = await prisma.opsSwap.findMany({ where, include: { cabinet: { select: { name: true } } }, orderBy: { startedAt: 'desc' }, take: 200 });
  const users = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(swaps.map((s) => s.userId))] } }, select: { id: true, firstName: true, lastName: true } })).map((u) => [u.id, `${u.firstName} ${u.lastName ?? ''}`.trim()]));
  const dayStart = new Date(new Date(Date.now() + 3600_000).setUTCHours(0, 0, 0, 0) - 3600_000);
  const today = await prisma.opsSwap.findMany({ where: { status: 'complete', startedAt: { gte: dayStart } }, select: { returnedSoc: true, price: true, paymentStatus: true } });
  const s = await getOpsSettings();
  const bands = s.pricing.bands.map((band) => {
    const inBand = today.filter((t) => t.returnedSoc != null && t.returnedSoc >= band.minPercent && t.returnedSoc <= band.maxPercent);
    return { ...band, count: inBand.length, collected: inBand.filter((t) => t.paymentStatus === 'paid').reduce((a, t) => a + Number(t.price ?? 0), 0) };
  });
  return {
    bands,
    swaps: swaps.map((x) => ({ ...x, price: x.price == null ? null : Number(x.price), rider: users.get(x.userId) ?? '—', stationName: x.cabinet.name })),
  };
}

// ---------------- Incidents / work orders ----------------
export async function listIncidents(status: string) {
  return prisma.opsIncident.findMany({ where: status === 'closed' ? { status: 'closed' } : { status: { not: 'closed' } }, orderBy: [{ createdAt: 'desc' }], take: 200 });
}

export async function incidentAction(staffId: string, id: string, b: { action?: string; assignee?: string; dueAt?: string }) {
  const i = await prisma.opsIncident.findUnique({ where: { id } });
  if (!i) throw new OpsError('Not found', 404);
  if (b.action === 'start') await prisma.opsIncident.update({ where: { id }, data: { status: 'in_progress', assignee: b.assignee || i.assignee || staffId, dueAt: b.dueAt ? new Date(b.dueAt) : i.dueAt } });
  else if (b.action === 'close') await prisma.opsIncident.update({ where: { id }, data: { status: 'closed', closedAt: new Date(), closedBy: staffId } });
  else throw new OpsError('Unknown action');
  await audit(staffId, `ops_incident_${b.action}`, 'ops_incident', id, i.title);
}

// ---------------- Settings ----------------
export async function settings() {
  return getOpsSettings();
}

export async function saveSettings(staffId: string, key: string, value: unknown) {
  if (!['pricing', 'battery', 'bike', 'lock', 'road', 'swap', 'service'].includes(key)) throw new OpsError('Unknown settings section');
  if (key === 'pricing') {
    const bands = (value as OpsSettings['pricing'])?.bands;
    if (!Array.isArray(bands) || !bands.every((x) => Number.isInteger(x.minPercent) && Number.isInteger(x.maxPercent) && (x.price === null || (Number.isFinite(x.price) && x.price >= 0)))) {
      throw new OpsError('Each price band needs a range and a price (or blank).');
    }
  }
  await saveOpsSetting(key as OpsSettingKey, value as never, staffId);
  if (key === 'battery') {
    const failed = await pushThresholdToAll();
    if (failed.length) throw new OpsError(`Saved, but these cabinets didn't take the new lowest charge: ${failed.join(', ')}. Save again when they're online.`, 502);
  }
}

// ---------------- Geofences (GPS-03) ----------------
export async function listGeofences() {
  const zones = await prisma.opsGeofence.findMany({ orderBy: { createdAt: 'desc' } });
  const since = new Date(Date.now() - 7 * 86400_000);
  const events = await prisma.opsGeofenceEvent.groupBy({ by: ['geofenceId'], where: { at: { gte: since } }, _count: true });
  const recent = await prisma.opsGeofenceEvent.findMany({ orderBy: { at: 'desc' }, take: 30 });
  const units = new Map((await prisma.bikeUnit.findMany({ where: { id: { in: [...new Set(recent.map((e) => e.bikeUnitId))] } }, select: { id: true, chassisNumber: true } })).map((u) => [u.id, u.chassisNumber]));
  const counts = new Map(events.map((e) => [e.geofenceId, e._count]));
  return {
    geofences: zones.map((z) => ({ ...z, eventsThisWeek: counts.get(z.id) ?? 0 })),
    events: recent.map((e) => ({ ...e, chassis: units.get(e.bikeUnitId) ?? '—', zone: zones.find((z) => z.id === e.geofenceId)?.name ?? '—' })),
  };
}

export async function saveGeofence(staffId: string, id: string | null, b: Record<string, unknown>) {
  const name = String(b.name ?? '').trim();
  const lat = Number(b.lat), lng = Number(b.lng), radiusM = Math.round(Number(b.radiusM));
  const kind = ['keep_in', 'keep_out', 'watch'].includes(String(b.kind)) ? String(b.kind) : 'keep_in';
  if (!name || !Number.isFinite(lat) || !Number.isFinite(lng)) throw new OpsError('Name and centre are required.');
  if (!(radiusM >= 50 && radiusM <= 100_000)) throw new OpsError('Radius is between 50 m and 100 km.');
  let bikeUnitIds: string[] | null = null;
  const chassis = String(b.chassis ?? '').split(/[\s,]+/).map((c) => c.trim().toUpperCase()).filter(Boolean);
  if (chassis.length) {
    const units = await prisma.bikeUnit.findMany({ where: { chassisNumber: { in: chassis } }, select: { id: true, chassisNumber: true } });
    const missing = chassis.filter((c) => !units.some((u) => u.chassisNumber === c));
    if (missing.length) throw new OpsError(`Unknown chassis: ${missing.join(', ')}`);
    bikeUnitIds = units.map((u) => u.id);
  }
  const data = { name, lat, lng, radiusM, kind, active: b.active !== false, bikeUnitIds: bikeUnitIds ?? Prisma.DbNull };
  const z = id
    ? await prisma.opsGeofence.update({ where: { id }, data })
    : await prisma.opsGeofence.create({ data: { ...data, createdBy: staffId } });
  await audit(staffId, id ? 'ops_geofence_updated' : 'ops_geofence_added', 'ops_geofence', z.id, `${name} · ${kind} · ${radiusM} m`);
  return z;
}

export async function deleteGeofence(staffId: string, id: string) {
  const z = await prisma.opsGeofence.update({ where: { id }, data: { active: false } });
  await audit(staffId, 'ops_geofence_removed', 'ops_geofence', id, z.name);
}

// ---------------- Road reports: merge duplicates (ROAD-02) ----------------
export async function mergeHazard(staffId: string, id: string, intoId: string) {
  if (!intoId || intoId === id) throw new OpsError('Pick the report to keep.');
  const [h, into] = await Promise.all([prisma.opsHazard.findUnique({ where: { id } }), prisma.opsHazard.findUnique({ where: { id: intoId } })]);
  if (!h || !into) throw new OpsError('Report not found', 404);
  await prisma.opsHazard.update({ where: { id }, data: { status: 'rejected', mergedInto: intoId, reviewedBy: staffId, reviewedAt: new Date() } });
  await audit(staffId, 'ops_hazard_merged', 'ops_hazard', id, `Merged into ${intoId}`);
}

// ---------------- Device replacement and rider sessions (GPS-04, REG-05) ----------------
export async function detachDevice(staffId: string, bikeUnitId: string, reason: string) {
  if (!reason.trim()) throw new OpsError('Give a reason.');
  const d = await prisma.opsDevice.findUnique({ where: { bikeUnitId } });
  if (!d) throw new OpsError('This bike has no device.', 404);
  await prisma.opsDeviceCommand.updateMany({ where: { deviceId: d.id, status: { notIn: FINAL } }, data: { status: 'cancelled', result: 'Device removed from bike', finishedAt: new Date() } });
  await prisma.opsDevice.update({ where: { id: d.id }, data: { bikeUnitId: null, zones: Prisma.DbNull } });
  await audit(staffId, 'ops_device_removed', 'bike_unit', bikeUnitId, `Device ${d.imei} removed: ${reason.trim()}`);
}

export async function signRiderOut(staffId: string, bikeUnitId: string, reason: string) {
  if (!reason.trim()) throw new OpsError('Give a reason.');
  const r = await prisma.opsRiderSession.updateMany({ where: { bikeUnitId, revokedAt: null }, data: { revokedAt: new Date() } });
  await audit(staffId, 'ops_rider_signed_out', 'bike_unit', bikeUnitId, `${r.count} rider app session(s) ended: ${reason.trim()}`);
  return { ended: r.count };
}

// ---------------- Exports (ADM-05) ----------------
export async function exportRows(staffId: string, kind: string, status: string) {
  await audit(staffId, 'ops_export', 'ops_export', kind, `Exported ${kind} (${status})`);
  if (kind === 'swaps') {
    const { swaps } = await listSwaps(status);
    return {
      file: `swaps-${new Date().toISOString().slice(0, 10)}.csv`,
      header: ['Receipt', 'Rider', 'Station', 'Return door', 'Collect door', 'Returned %', 'Issued %', 'Status', 'Payment', 'Price (NGN)', 'Started', 'Completed', 'Note'],
      rows: swaps.map((s) => [s.number, s.rider, s.stationName, s.returnDoor, s.collectDoor ?? '', s.returnedSoc ?? '', s.issuedSoc ?? '', s.status, s.paymentStatus, s.price ?? '', s.startedAt.toISOString(), s.completedAt?.toISOString() ?? '', s.failureReason ?? '']),
    };
  }
  if (kind === 'incidents') {
    const list = await listIncidents(status);
    return {
      file: `incidents-${new Date().toISOString().slice(0, 10)}.csv`,
      header: ['Opened', 'Severity', 'Kind', 'Title', 'Details', 'Status', 'Closed'],
      rows: list.map((i) => [i.createdAt.toISOString(), i.severity, i.kind, i.title, i.details ?? '', i.status, i.closedAt?.toISOString() ?? '']),
    };
  }
  if (kind === 'batteries') {
    const { batteries } = await listBatteries('', status);
    return {
      file: `batteries-${new Date().toISOString().slice(0, 10)}.csv`,
      header: ['Serial', 'Status', 'Where', 'Charge %', 'Health %', 'Cycles', 'Cell °C', 'Last reading'],
      rows: batteries.map((p) => [p.serial, p.status, p.custody, p.soc ?? '', p.soh ?? '', p.cycles ?? '', p.tempCell ?? '', p.lastReadingAt?.toISOString() ?? '']),
    };
  }
  throw new OpsError('Unknown export');
}
