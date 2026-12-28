// ============================================================
// Omni IoT display protocol v1.4.8, TCP side (section 1). The gateway passes each
// line from a bike here and sends back what this returns.
//
//   bike → server   *SCOR,OM,<IMEI>,<CMD>,<fields…>#
//   server → bike   0xFFFF *SCOS,OM,<IMEI>,<CMD>,<fields…>#\n   (the gateway adds 0xFFFF)
//
// Safety (BRD BIKE-03/04/05): a lock is only sent once the bike has reported speed 0
// for `stoppedForSec`; otherwise it waits ("waiting_to_stop"). Every command records each
// state; nothing is shown as done until the bike confirms it. Riders' own locks follow the
// same path with a shorter wait (they are standing at the bike): see rider-control.ts.
// ============================================================
import prisma from '../prisma';
import logger from '../logger';
import { currentRiderOf, openIncident } from './common';
import { onFall } from './emergency';
import { getOpsSettings } from './settings';
import { checkGeofences } from './geofence';
import { alertRider } from './rider-push';
import { nearestStations } from './rider-views';
import { tellRiderLock } from './rider-control';
import { endTrip, onFix, onSpeed, startTrip } from './trips';

/** How long a rider's bike must be still before their own lock is sent. */
export const RIDER_STILL_SEC = 5;
const EVENT_LOST = 16, EVENT_FOUND = 17;

const ALARMS: Record<string, string> = {
  '1': 'Moved while locked', '2': 'Fall detected', '3': 'Device removed', '4': 'Low battery', '6': 'Lifted up', '7': 'Device reconnected after removal',
};

export interface OmniMessage { imei: string; cmd: string; f: string[] }

/** "*SCOR,OM,123456789123456,H0,0,412,28,80,0#" → { imei, cmd, f } */
export function parseOmniLine(raw: string): OmniMessage | null {
  // The manual prints the card request (C0) with the server's prefix, so accept both.
  const i = raw.search(/\*SCO[RS],/);
  if (i < 0) return null;
  const body = raw.slice(i).replace(/#[\s\S]*$/, '').trim();
  const p = body.split(',');
  if (p.length < 4 || !/^\d{15}$/.test(p[2])) return null;
  return { imei: p[2], cmd: p[3], f: p.slice(4).map((x) => x.trim()) };
}

export const omniOut = (imei: string, cmd: string, ...fields: (string | number)[]) =>
  `*SCOS,OM,${imei},${[cmd, ...fields].join(',')}#`;

/** ddmm.mmmm + N/S → decimal degrees (protocol 1.3.12). */
export function nmeaToDeg(v: string, hemi: string): number | null {
  if (!v) return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  const deg = Math.floor(n / 100);
  const val = deg + (n - deg * 100) / 60;
  return hemi === 'S' || hemi === 'W' ? -val : val;
}

const num = (s: string | undefined) => (s == null || s === '' || !Number.isFinite(Number(s)) ? null : Number(s));

/** Handle one message from a bike; returns lines to send back. */
export async function handleOmni(msg: OmniMessage): Promise<string[]> {
  const now = new Date();
  const { imei, cmd, f } = msg;
  let d = await prisma.opsDevice.findUnique({ where: { imei } });
  if (!d) d = await prisma.opsDevice.create({ data: { imei } }); // unknown device: listed for staff to fit to a bike
  const base = { online: true, lastSeenAt: now };
  const out: string[] = [];

  switch (cmd) {
    case 'Q0': { // sign-in: send our settings and ask who it is
      await prisma.opsDevice.update({ where: { id: d.id }, data: { ...base, connectedAt: now, iotVolts: (num(f[0]) ?? 0) / 100 || null, chargePercent: num(f[1]), signal: num(f[2]) } });
      const s = await getOpsSettings();
      out.push(
        omniOut(imei, 'S5', s.bike.sensitivity, 2, s.bike.heartbeatSec, s.bike.statusWhileRidingSec),
        omniOut(imei, 'D1', s.bike.trackingSec),
        omniOut(imei, 'S4', 0, 0, 0, 2, 0, s.bike.speedLimits.low, s.bike.speedLimits.medium, s.bike.speedLimits.high),
        omniOut(imei, 'G0'), omniOut(imei, 'I0'), omniOut(imei, 'M0'), omniOut(imei, 'S6'),
        omniOut(imei, 'V1', d.alarmOn ? 2 : 1, 0, 0, 0),
        omniOut(imei, 'V4', s.bike.lockButtonEnabled ? 1 : 2), // the lock / unlock button on the bike (1.4.8)
      );
      // Protocol 1.4.6: on or off only, the time is the maker's. The first field keeps the speed limits on.
      if (s.bike.autoPowerOff !== 'default') out.push(omniOut(imei, 'V2', 1, s.bike.autoPowerOff === 'on' ? 2 : 1));
      break;
    }
    case 'H0': // heartbeat
      await updateState(d.id, { ...base, locked: f[0] === '1', iotVolts: (num(f[1]) ?? 0) / 100 || null, signal: num(f[2]), chargePercent: num(f[3]), charging: f[4] === '1' });
      if (d.bikeUnitId) await checkRiderBattery(d.bikeUnitId, num(f[3]), f[4] === '1');
      break;
    case 'S6': { // bike information
      const speed = num(f[2]) != null ? num(f[2])! / 10 : null;
      const after = await updateState(d.id, {
        ...base, chargePercent: num(f[0]), mode: num(f[1]), speedKmh: speed, speedAt: speed == null ? undefined : now, charging: f[3] === '1',
        batteryVolts: num(f[4]) != null ? num(f[4])! / 10 : null, locked: f[6] === '1', signal: num(f[7]),
        tripKm: num(f[8]) != null ? (num(f[8])! * 10) / 1000 : null, odometerKm: num(f[9]) != null ? (num(f[9])! * 10) / 1000 : null,
        stoppedSince: speed === 0 ? d.stoppedSince ?? now : null,
      });
      await onSpeed(after);
      if (d.bikeUnitId) await checkRiderBattery(d.bikeUnitId, num(f[0]), f[3] === '1');
      break;
    }
    case 'S4': // speed limits echoed back (values 6–8 are low/medium/high)
      await prisma.opsDevice.update({ where: { id: d.id }, data: { ...base, speedLimits: { low: num(f[5]), medium: num(f[6]), high: num(f[7]) } } });
      break;
    case 'D0': case 'D1': {
      if (cmd === 'D0' && f[2] === 'A') {
        const lat = nmeaToDeg(f[3], f[4]), lng = nmeaToDeg(f[5], f[6]);
        const t = f[1] ?? '', dt = f[9] ?? '';
        const fixAt = dt.length === 6 && t.length >= 6
          ? new Date(Date.UTC(2000 + Number(dt.slice(4, 6)), Number(dt.slice(2, 4)) - 1, Number(dt.slice(0, 2)), Number(t.slice(0, 2)), Number(t.slice(2, 4)), Number(t.slice(4, 6))))
          : now;
        const after = await prisma.opsDevice.update({ where: { id: d.id }, data: { ...base, lat, lng, satellites: num(f[7]), hdop: num(f[8]), fixAt } });
        await onFix(after, num(f[8]));
        await checkGeofences(d.id, d.bikeUnitId, lat, lng, num(f[8]), d.zones);
        await finishCommand(d.id, 'position', 'confirmed', 'Position received');
      } else {
        await prisma.opsDevice.update({ where: { id: d.id }, data: base });
      }
      break;
    }
    case 'W0': { // alarm
      const code = f[0];
      await prisma.opsDevice.update({ where: { id: d.id }, data: { ...base, lastAlarm: num(code), lastAlarmAt: now } });
      await onAlarm(d.id, d.bikeUnitId, code);
      out.push(omniOut(imei, 'W0'));
      break;
    }
    case 'E0': // controller fault code
      await prisma.opsDevice.update({ where: { id: d.id }, data: { ...base, lastFault: num(f[0]) || null, lastFaultAt: num(f[0]) ? now : null } });
      if (d.bikeUnitId && num(f[0])) await openIncident({ severity: 'medium', kind: 'fault_code', title: `Controller fault code ${f[0]}`, assetType: 'bike', assetId: d.bikeUnitId });
      out.push(omniOut(imei, 'E0'));
      break;
    case 'G0':
      await prisma.opsDevice.update({ where: { id: d.id }, data: { ...base, firmware: `IoT ${f[0]} (${f[1]}) · controller ${f[2] ?? '—'} · BMS ${f[3] ?? '—'}` } });
      break;
    case 'I0':
      await prisma.opsDevice.update({ where: { id: d.id }, data: { ...base, iccid: f[0] || null } });
      break;
    case 'M0':
      await prisma.opsDevice.update({ where: { id: d.id }, data: { ...base, bleMac: f[0] || null } });
      break;
    case 'R0': { // the bike's one-time key for a lock / unlock
      const op = f[0], key = num(f[1]), locking = op === '1' || op === '3';
      const c = await prisma.opsDeviceCommand.findFirst({ where: { deviceId: d.id, status: 'sent', kind: locking ? 'lock' : 'unlock' }, orderBy: { requestedAt: 'desc' } });
      const held = await prisma.opsDevice.update({ where: { id: d.id }, data: base });
      if (c && key != null && !(c.kind === 'unlock' && c.source !== 'staff' && (held.staffHold || held.lostAt))) {
        await prisma.opsDeviceCommand.update({ where: { id: c.id }, data: { status: 'acknowledged', opKey: key } });
        out.push(locking ? omniOut(imei, 'L1', key) : omniOut(imei, 'L0', key, f[2], f[3]));
      }
      break;
    }
    case 'L0': { // unlock result
      const ok = f[0] === '0';
      await updateState(d.id, { ...base, ...(ok ? { locked: false } : {}) });
      const c = await finishCommand(d.id, 'unlock', ok ? 'confirmed' : 'failed', ok ? 'Bike reports unlocked' : `Unlock refused (${f[0]})`);
      if (ok && c?.source === 'staff') await prisma.opsDevice.update({ where: { id: d.id }, data: { staffHold: false } });
      if (ok && c && d.bikeUnitId) await tellRiderLock(d.bikeUnitId, false, c.source);
      out.push(omniOut(imei, 'L0'));
      break;
    }
    case 'L1': { // lock result
      const r = f[0];
      if (r === '3') {
        // Moving: never cut power. Back to waiting until it has stopped (BIKE-04).
        const c = await prisma.opsDeviceCommand.findFirst({ where: { deviceId: d.id, kind: 'lock', status: { in: ['acknowledged', 'sent'] } } });
        if (c) await prisma.opsDeviceCommand.update({ where: { id: c.id }, data: { status: 'waiting_to_stop', result: 'Bike was moving; waiting for it to stop' } });
        await prisma.opsDevice.update({ where: { id: d.id }, data: { ...base, stoppedSince: null } });
      } else {
        const ok = r === '0';
        await updateState(d.id, { ...base, ...(ok ? { locked: true } : {}) });
        const c = await finishCommand(d.id, 'lock', ok ? 'confirmed' : 'failed', ok ? 'Bike reports locked' : `Lock refused (${r})`);
        if (ok && c) await prisma.opsDevice.update({ where: { id: d.id }, data: { lockedBy: c.source } });
        if (!ok && c?.source === 'staff') await releaseHold(d.id);
        if (ok && c && d.bikeUnitId) await tellRiderLock(d.bikeUnitId, true, c.source);
      }
      out.push(omniOut(imei, 'L1'));
      break;
    }
    case 'V0':
      await prisma.opsDevice.update({ where: { id: d.id }, data: base });
      if (f[0] === '2') await finishCommand(d.id, 'locate', 'confirmed', 'Locate sound played');
      break;
    case 'V1': { // alarm sound setting, echoed back
      const on = f[0] === '2' ? true : f[0] === '1' ? false : null;
      await prisma.opsDevice.update({ where: { id: d.id }, data: { ...base, ...(on == null ? {} : { alarmOn: on }) } });
      await finishCommand(d.id, 'alarm', 'confirmed', on === false ? 'Alarm sound off' : 'Alarm sound on');
      break;
    }
    case 'S7': { // riding mode, echoed back (it goes back to the default at the next unlock)
      const mode = num(f[1]);
      await prisma.opsDevice.update({ where: { id: d.id }, data: { ...base, ...(mode ? { mode } : {}) } });
      await finishCommand(d.id, 'mode', 'confirmed', 'Riding mode set');
      break;
    }
    case 'S1':
      await prisma.opsDevice.update({ where: { id: d.id }, data: base });
      if (num(f[0]) === EVENT_LOST || num(f[0]) === EVENT_FOUND) await finishCommand(d.id, 'lost', 'confirmed', num(f[0]) === EVENT_LOST ? 'Bike marked lost' : 'Lost mark cleared');
      break;
    case 'C0': { // an NFC card held to the bike (only on IoTs with a card reader)
      await prisma.opsDevice.update({ where: { id: d.id }, data: base });
      if (f[0] === '0' && d.bikeUnitId) out.push(...await unlockWithCard(d, f[2] ?? ''));
      break;
    }
    default:
      await prisma.opsDevice.update({ where: { id: d.id }, data: base });
  }
  return out;
}

/** Updates the device, and starts / ends a ride on unlock / lock. */
async function updateState(deviceId: string, data: Record<string, unknown>) {
  const before = await prisma.opsDevice.findUnique({ where: { id: deviceId } });
  const after = await prisma.opsDevice.update({ where: { id: deviceId }, data: data.locked === false ? { ...data, lockedBy: null } : data });
  if (before?.bikeUnitId && before.locked !== after.locked && after.locked != null) await (after.locked ? endTrip(after) : startTrip(after));
  return after;
}

/** A staff lock that never happened no longer holds the bike (unless it is locked already). */
export async function releaseHold(deviceId: string) {
  await prisma.opsDevice.updateMany({ where: { id: deviceId, locked: { not: true } }, data: { staffHold: false } });
}

async function finishCommand(deviceId: string, kind: string, status: 'confirmed' | 'failed', result: string) {
  const c = await prisma.opsDeviceCommand.findFirst({ where: { deviceId, kind, status: { in: ['sent', 'acknowledged'] } }, orderBy: { requestedAt: 'desc' } });
  if (c) await prisma.opsDeviceCommand.update({ where: { id: c.id }, data: { status, result, finishedAt: new Date() } });
  return c;
}

export const BATTERY_LOW_TITLE = 'Battery low';
export const BATTERY_CRITICAL_TITLE = 'Battery critical';
export const BATTERY_CRITICAL_PERCENT = 10;

/** Which battery warning a charge reading calls for, if any. */
export function batteryLevel(percent: number | null, charging: boolean, warnAt: number): 'low' | 'critical' | null {
  if (percent == null || charging) return null;
  if (percent <= BATTERY_CRITICAL_PERCENT) return 'critical';
  if (percent <= warnAt) return 'low';
  return null;
}

/**
 * Low (Ops Settings → battery.riderLowChargeWarn) and critical (10%) charge warnings.
 * Each goes out once per battery: not again until the rider swaps, or for 24 hours.
 * A critical warning still follows a low one; a low one never follows a critical one.
 */
async function checkRiderBattery(bikeUnitId: string, percent: number | null, charging: boolean) {
  try {
    const s = await getOpsSettings();
    const level = batteryLevel(percent, charging, s.battery.riderLowChargeWarn);
    if (!level) return;
    const rider = await currentRiderOf(bikeUnitId);
    if (!rider?.userId) return;
    const swap = await prisma.opsSwap.findFirst({ where: { bikeUnitId, status: 'complete', completedAt: { not: null } }, orderBy: { completedAt: 'desc' }, select: { completedAt: true } });
    const since = new Date(Math.max(Date.now() - 24 * 3600_000, swap?.completedAt?.getTime() ?? 0));
    const titles = level === 'critical' ? [BATTERY_CRITICAL_TITLE] : [BATTERY_LOW_TITLE, BATTERY_CRITICAL_TITLE];
    const sent = await prisma.opsRiderAlert.findFirst({ where: { userId: rider.userId, kind: 'battery', title: { in: titles }, createdAt: { gte: since } }, select: { id: true } });
    if (sent) return;

    const d = await prisma.opsDevice.findUnique({ where: { bikeUnitId }, select: { lat: true, lng: true } });
    const near = d?.lat != null && d?.lng != null ? (await nearestStations(d.lat, d.lng, 5)).find((x) => x.ready > 0) : undefined;
    const where = near
      ? `${near.name} is ${near.distanceKm} km away with ${near.ready} ${near.ready === 1 ? 'battery' : 'batteries'} ready.`
      : 'Head to a DandoEv station to swap.';
    await alertRider({
      userId: rider.userId,
      kind: 'battery',
      title: level === 'critical' ? BATTERY_CRITICAL_TITLE : BATTERY_LOW_TITLE,
      body: level === 'critical' ? `Charge at ${percent}%. Swap now before the bike stops. ${where}` : `Charge at ${percent}%. ${where}`,
      action: near ? `open_station:${near.id}` : undefined,
    });
  } catch (e) {
    logger.error({ e: (e as Error).message, bikeUnitId }, 'Rider battery alert failed');
  }
}

async function onAlarm(deviceId: string, bikeUnitId: string | null, code: string) {
  const title = ALARMS[code] ?? `Alarm ${code}`;
  if (!bikeUnitId) return;
  const at = await prisma.opsDevice.findUnique({ where: { id: deviceId }, select: { lat: true, lng: true } });
  // A bike being moved repeats itself every few seconds: one line a minute is enough history.
  const again = await prisma.opsBikeAlarm.count({ where: { bikeUnitId, code: num(code) ?? 0, answeredAt: null, at: { gte: new Date(Date.now() - 60_000) } } });
  if (!again) await prisma.opsBikeAlarm.create({ data: { bikeUnitId, code: num(code) ?? 0, lat: at?.lat, lng: at?.lng } });
  const unit = await prisma.bikeUnit.findUnique({ where: { id: bikeUnitId }, select: { chassisNumber: true } });
  await openIncident({ severity: ['1', '3', '6'].includes(code) ? 'high' : 'medium', kind: 'bike_alarm', title: `${title}: ${unit?.chassisNumber ?? ''}`, assetType: 'bike', assetId: bikeUnitId });
  if (code === '1' || code === '6') {
    const rider = await currentRiderOf(bikeUnitId);
    if (rider) {
      await alertRider({ userId: rider.userId, kind: 'security', title: 'Your bike moved while parked', body: "If you didn't move it, call DandoEv straight away.", action: 'call_support' });
    }
  }
  if (code === '2') {
    const rider = await currentRiderOf(bikeUnitId);
    if (rider && !(await onFall(deviceId, bikeUnitId, rider.userId))) {
      await alertRider({ userId: rider.userId, kind: 'security', title: 'Your bike fell over', body: 'It was parked at the time. Check on it, and call DandoEv if it’s damaged.', action: 'call_support' });
    }
  }
  logger.warn({ deviceId, code }, 'Bike alarm');
}

/** Card numbers as the bike sends them: 16 hex characters, padded with zeros. */
export const cardNumber = (raw: string) => {
  const n = raw.trim().toUpperCase().replace(/[^0-9A-F]/g, '');
  return n.length >= 8 && n.length <= 16 ? n.padStart(16, '0') : null;
};

/** Unlocks for a card staff gave to this bike, unless staff hold it or it's reported stolen. */
async function unlockWithCard(d: { id: string; imei: string; bikeUnitId: string | null; staffHold: boolean; lostAt: Date | null }, raw: string): Promise<string[]> {
  const number = cardNumber(raw);
  const card = number ? await prisma.opsNfcCard.findUnique({ where: { number } }) : null;
  if (!card?.active || card.bikeUnitId !== d.bikeUnitId || d.staffHold || d.lostAt) {
    logger.warn({ deviceId: d.id, card: number?.slice(-4) }, 'NFC card refused');
    return [];
  }
  const open = await prisma.opsDeviceCommand.count({ where: { deviceId: d.id, kind: { in: ['lock', 'unlock'] }, status: { in: ['requested', 'waiting_to_stop', 'sent', 'acknowledged'] } } });
  if (open) return [];
  const c = await prisma.opsDeviceCommand.create({ data: { deviceId: d.id, kind: 'unlock', source: 'card', status: 'sent', attempts: 1, reason: `Card: ${card.label}`, requestedBy: card.id, expiresAt: new Date(Date.now() + 60_000) } });
  await prisma.opsNfcCard.update({ where: { id: card.id }, data: { lastUsedAt: new Date() } });
  return [omniOut(d.imei, 'R0', 2, 20, opUser(c.id), Math.floor(Date.now() / 1000))];
}

/** The numeric user id the protocol wants, from the command's id. */
const opUser = (id: string) => parseInt(id.replace(/-/g, '').slice(0, 6), 16) % 100000;

/** Safe to lock: a 0 km/h reading made after the lock was asked for, and still for long enough. */
export function stillEnough(
  d: { speedKmh: number | null; speedAt: Date | null; stoppedSince: Date | null },
  c: { source: string; value: number | null; requestedAt: Date }, stoppedForSec: number, now: number,
): boolean {
  if (d.speedKmh !== 0 || !d.stoppedSince || !d.speedAt || d.speedAt < c.requestedAt || now - d.speedAt.getTime() > 30_000) return false;
  const sec = c.source === 'rider' && c.value == null ? RIDER_STILL_SEC : stoppedForSec;
  return now - d.stoppedSince.getTime() >= sec * 1000;
}

/**
 * Lines to send to connected bikes now: new commands, locks waiting for the bike to stop,
 * retries, expiries. Called by the gateway every couple of seconds.
 */
export async function pendingOmniLines(imeis: string[]): Promise<Record<string, string[]>> {
  if (!imeis.length) return {};
  const s = await getOpsSettings();
  const now = Date.now();
  const devices = await prisma.opsDevice.findMany({ where: { imei: { in: imeis } }, include: { commands: { where: { status: { in: ['requested', 'waiting_to_stop', 'sent', 'acknowledged'] } } } } });
  const out: Record<string, string[]> = {};
  for (const d of devices) {
    const lines: string[] = [];
    for (const c of d.commands) {
      if (c.expiresAt.getTime() < now) {
        await prisma.opsDeviceCommand.update({ where: { id: c.id }, data: { status: 'expired', finishedAt: new Date(), result: c.status === 'waiting_to_stop' ? 'Bike never stopped long enough' : 'No reply from the bike' } });
        if (c.kind === 'lock' && c.source === 'staff') await releaseHold(d.id);
        continue;
      }
      const uid = opUser(c.id);
      const ts = Math.floor(now / 1000);
      if (c.kind === 'lock' && (c.status === 'requested' || c.status === 'waiting_to_stop')) {
        if (!stillEnough(d, c, s.lock.stoppedForSec, now)) {
          // Ask for a fresh speed now, then regularly while waiting (the update stamps updatedAt).
          if (c.status !== 'waiting_to_stop' || now - c.updatedAt.getTime() > (c.source === 'rider' && c.value == null ? 4_000 : 20_000)) {
            lines.push(omniOut(d.imei, 'S6'));
            await prisma.opsDeviceCommand.update({ where: { id: c.id }, data: { status: 'waiting_to_stop' } });
          }
          continue;
        }
        lines.push(omniOut(d.imei, 'R0', 1, 20, uid, ts));
        await prisma.opsDeviceCommand.update({ where: { id: c.id }, data: { status: 'sent', attempts: { increment: 1 } } });
      } else if (c.kind === 'unlock' && c.source !== 'staff' && (d.staffHold || d.lostAt)) {
        await prisma.opsDeviceCommand.update({ where: { id: c.id }, data: { status: 'cancelled', finishedAt: new Date(), result: 'Held by DandoEv' } });
      } else if (c.kind === 'unlock' && c.status === 'requested') {
        lines.push(omniOut(d.imei, 'R0', 0, 20, uid, ts));
        await prisma.opsDeviceCommand.update({ where: { id: c.id }, data: { status: 'sent', attempts: { increment: 1 } } });
      } else if (c.kind === 'position' && c.status === 'requested') {
        lines.push(omniOut(d.imei, 'D0'));
        await prisma.opsDeviceCommand.update({ where: { id: c.id }, data: { status: 'sent', attempts: { increment: 1 } } });
      } else if (c.kind === 'locate' && c.status === 'requested') {
        lines.push(omniOut(d.imei, 'V0', 2));
        await prisma.opsDeviceCommand.update({ where: { id: c.id }, data: { status: 'sent', attempts: { increment: 1 } } });
      } else if (['alarm', 'mode', 'lost'].includes(c.kind) && c.status === 'requested') {
        lines.push(c.kind === 'alarm' ? omniOut(d.imei, 'V1', c.value ? 2 : 1, 0, 0, 0)
          : c.kind === 'mode' ? omniOut(d.imei, 'S7', 0, c.value ?? 0, 0, 0, 0, 0)
            : omniOut(d.imei, 'S1', c.value ? EVENT_LOST : EVENT_FOUND));
        await prisma.opsDeviceCommand.update({ where: { id: c.id }, data: { status: 'sent', attempts: { increment: 1 } } });
      } else if ((c.status === 'sent' || c.status === 'acknowledged') && now - c.updatedAt.getTime() > 45_000) {
        // No answer: try again (up to 3 times), then give up honestly.
        if (c.attempts >= 3) {
          await prisma.opsDeviceCommand.update({ where: { id: c.id }, data: { status: 'failed', finishedAt: new Date(), result: 'No reply after 3 tries' } });
          if (c.kind === 'lock' && c.source === 'staff') await releaseHold(d.id);
        } else await prisma.opsDeviceCommand.update({ where: { id: c.id }, data: { status: c.kind === 'lock' ? 'waiting_to_stop' : 'requested' } });
      }
    }
    if (lines.length) out[d.imei] = lines;
  }
  return out;
}

export async function omniDisconnected(imei: string) {
  await prisma.opsDevice.updateMany({ where: { imei }, data: { online: false } });
}
