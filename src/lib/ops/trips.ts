// ============================================================
// Rides. A ride starts when the bike is unlocked (or moves again after a long stop) and ends
// when it's locked or has stood still for 15 minutes. While it's open, each GPS fix that
// moved is kept, so the rider can see where they went (BRD GPS-02: their own rides only).
// ============================================================
import prisma from '../prisma';
import logger from '../logger';
import { bikeSpecs } from '../bike-specs';
import { currentRiderOf, distanceM } from './common';
import { cellOf, knownPlaces, learnPlaces } from './places';

export const RIDE_GAP_MIN = 15;
/** Shorter than this is wheeling the bike about, not a ride. */
export const MIN_RIDE_KM = 0.1;
/** What a petrol motorbike would have put out, in kg of CO₂ per km (about 2.5 L/100 km). */
export const PETROL_CO2_KG_PER_KM = 0.058;

type Device = {
  bikeUnitId: string | null; lat: number | null; lng: number | null; odometerKm: number | null;
  chargePercent: number | null; locked: boolean | null; speedKmh: number | null; stoppedSince: Date | null;
};

const round1 = (n: number) => Math.round(n * 10) / 10;

export const co2SavedKg = (km: number) => round1(km * PETROL_CO2_KG_PER_KM);

/** Average speed over the whole ride, stops included; null when there's too little to go on. */
export function averageKmh(km: number, minutes: number): number | null {
  return km >= MIN_RIDE_KM && minutes > 0 ? round1(km / (minutes / 60)) : null;
}

/** Charge used, or null when the battery was swapped or charged on the way. */
export function chargeUsed(start: number | null, end: number | null): number | null {
  return start != null && end != null && end <= start ? start - end : null;
}

/** A rise of this much between readings is a swapped or charged battery, not a wobble. */
const RECHARGE = 5;

/** Charge used over a ride from its readings in order, however many times the battery was swapped. */
export function chargeSpent(readings: (number | null)[]): number | null {
  const r = readings.filter((x): x is number => x != null);
  if (r.length < 2) return null;
  let used = 0, top = r[0], low = r[0];
  for (const x of r) {
    if (x >= low + RECHARGE) {
      used += top - low;
      top = low = x;
    } else low = Math.min(low, x);
  }
  return used + top - low;
}

/** Watt-hours for a share of a full battery; null when either isn't known. */
export const whOf = (percent: number | null, packWh: number | null) => (percent != null && packWh ? Math.round((packWh * percent) / 100) : null);

export function trailKm(points: { lat: number; lng: number }[]): number {
  let m = 0;
  for (let i = 1; i < points.length; i++) m += distanceM(points[i - 1].lat, points[i - 1].lng, points[i].lat, points[i].lng);
  return m / 1000;
}

/** "Near Yaba station" when within 1.5 km of a cabinet, else rough coordinates. */
export async function placeLabel(lat: number | null, lng: number | null): Promise<string | null> {
  if (lat == null || lng == null) return null;
  const cabs = await prisma.opsCabinet.findMany({ select: { name: true, lat: true, lng: true } });
  const near = cabs.map((c) => ({ c, d: distanceM(lat, lng, c.lat, c.lng) })).sort((a, b) => a.d - b.d)[0];
  return near && near.d < 1500 ? `Near ${near.c.name}` : `${lat.toFixed(3)}, ${lng.toFixed(3)}`;
}

export const openTrip = (bikeUnitId: string) =>
  prisma.opsTrip.findFirst({ where: { bikeUnitId, endedAt: null }, orderBy: { startedAt: 'desc' } });

export async function startTrip(d: Device) {
  if (!d.bikeUnitId || (await openTrip(d.bikeUnitId))) return;
  const rider = await currentRiderOf(d.bikeUnitId);
  await prisma.opsTrip.create({
    data: {
      bikeUnitId: d.bikeUnitId, userId: rider?.userId, startedAt: new Date(), startOdoKm: d.odometerKm,
      startCharge: d.chargePercent, fromLabel: await placeLabel(d.lat, d.lng),
    },
  });
}

export async function endTrip(d: Device) {
  if (!d.bikeUnitId) return;
  const trip = await openTrip(d.bikeUnitId);
  if (!trip) return;
  // The ride ended when the bike stopped, not when someone locked it.
  const endedAt = d.stoppedSince && d.stoppedSince > trip.startedAt ? d.stoppedSince : new Date();
  const points = await prisma.opsTripPoint.findMany({ where: { tripId: trip.id }, orderBy: { at: 'asc' }, select: { lat: true, lng: true, charge: true } });
  const km = d.odometerKm != null && trip.startOdoKm != null
    ? Math.max(0, d.odometerKm - trip.startOdoKm)
    : trailKm(points);
  await prisma.opsTrip.update({
    where: { id: trip.id },
    data: {
      endedAt, km, minutes: Math.round((endedAt.getTime() - trip.startedAt.getTime()) / 60_000), endCharge: d.chargePercent, toLabel: await placeLabel(d.lat, d.lng),
      chargeUsed: chargeSpent([trip.startCharge, ...points.map((p) => p.charge), d.chargePercent]),
    },
  });
}

/** A new speed reading: opens a ride if the bike set off again, and keeps its top speed. */
export async function onSpeed(d: Device) {
  if (!d.bikeUnitId || d.locked || !d.speedKmh) return;
  const trip = await openTrip(d.bikeUnitId);
  if (!trip) return startTrip(d);
  if (d.speedKmh > (trip.maxKmh ?? 0)) await prisma.opsTrip.update({ where: { id: trip.id }, data: { maxKmh: d.speedKmh } });
}

/** A new GPS fix during a ride. Poor fixes and fixes that hardly moved are left out. */
export async function onFix(d: Device, hdop: number | null) {
  if (!d.bikeUnitId || d.locked || d.lat == null || d.lng == null || (hdop != null && hdop > 5)) return;
  const trip = await openTrip(d.bikeUnitId);
  if (!trip) return;
  const last = await prisma.opsTripPoint.findFirst({ where: { tripId: trip.id }, orderBy: { at: 'desc' } });
  if (last && distanceM(last.lat, last.lng, d.lat, d.lng) < 15) return;
  await prisma.opsTripPoint.create({ data: { tripId: trip.id, lat: d.lat, lng: d.lng, speedKmh: d.speedKmh, charge: d.chargePercent } });
}

type RoutePoint = { lat: number; lng: number; at: Date; charge: number | null };
export type AreaStop = { area: string; at: string; minutes: number; km: number; chargeUsed: number | null };

/** Clipping the corner of an area for less than this isn't having been there. */
const MIN_AREA_KM = 0.3;

/** The areas a route went through, in order: when it got to each, and what that stretch took. */
export function areasAlong(points: RoutePoint[], names: Map<string, string | null>): AreaStop[] {
  const runs: { area: string; from: number }[] = [];
  points.forEach((p, i) => {
    const area = names.get(cellOf(p));
    if (area && runs.at(-1)?.area !== area) runs.push({ area, from: runs.length ? i : 0 });
  });
  const upTo = (i: number, list: typeof runs) => list[i + 1]?.from ?? points.length - 1;
  const kept: typeof runs = [];
  runs.forEach((r, i) => {
    const brief = i > 0 && i < runs.length - 1 && trailKm(points.slice(r.from, upTo(i, runs) + 1)) < MIN_AREA_KM;
    if (!brief && kept.at(-1)?.area !== r.area) kept.push(r);
  });
  return kept.map((r, i) => {
    const stretch = points.slice(r.from, upTo(i, kept) + 1);
    return {
      area: r.area, at: stretch[0].at.toISOString(),
      minutes: Math.round((stretch[stretch.length - 1].at.getTime() - stretch[0].at.getTime()) / 60_000),
      km: round1(trailKm(stretch)), chargeUsed: chargeSpent(stretch.map((p) => p.charge)),
    };
  });
}

let naming = false;
/** Puts area names (and battery use, for rides from before it was kept) on finished rides, a few at a time. */
export async function namePlaces() {
  if (naming) return;
  naming = true;
  try {
    const trips = await prisma.opsTrip.findMany({ where: { endedAt: { not: null }, placedAt: null, km: { gte: MIN_RIDE_KM } }, orderBy: { startedAt: 'desc' }, take: 3 });
    for (const t of trips) {
      const points = await prisma.opsTripPoint.findMany({ where: { tripId: t.id }, orderBy: { at: 'asc' }, select: { lat: true, lng: true, at: true, charge: true } });
      const cells = [...new Set(points.map(cellOf))];
      if (!(await learnPlaces(cells))) return; // tried again on a later sweep
      const stops = areasAlong(points, await knownPlaces(cells));
      await prisma.opsTrip.update({
        where: { id: t.id },
        data: {
          placedAt: new Date(), areas: stops.map((s) => s.area),
          ...(stops.length ? { fromLabel: stops[0].area, toLabel: stops[stops.length - 1].area } : {}),
          ...(t.chargeUsed == null ? { chargeUsed: chargeSpent([t.startCharge, ...points.map((p) => p.charge), t.endCharge]) } : {}),
        },
      });
    }
  } catch (e) {
    logger.warn({ error: (e as Error).message }, 'Naming the areas of rides failed');
  } finally {
    naming = false;
  }
}

/** Ends rides on bikes that have stood still for a while without being locked. */
export async function sweepTrips(now = Date.now()) {
  void namePlaces(); // asks Google, so nothing waits for it
  const open = await prisma.opsTrip.findMany({ where: { endedAt: null }, select: { bikeUnitId: true } });
  if (!open.length) return;
  const still = await prisma.opsDevice.findMany({
    where: { bikeUnitId: { in: open.map((t) => t.bikeUnitId) }, stoppedSince: { lt: new Date(now - RIDE_GAP_MIN * 60_000) } },
  });
  for (const d of still) await endTrip(d);
}

type TripRow = {
  id: string; startedAt: Date; endedAt: Date | null; km: number; minutes: number; fromLabel: string | null; toLabel: string | null;
  maxKmh: number | null; startCharge: number | null; endCharge: number | null; chargeUsed: number | null;
};

const usedOn = (t: Pick<TripRow, 'chargeUsed' | 'startCharge' | 'endCharge'>) => t.chargeUsed ?? chargeUsed(t.startCharge, t.endCharge);
/** A place name fit for a rider: never bare coordinates. */
const named = (label: string | null, otherwise: string) => (label && !/^-?\d+\.\d+, -?\d/.test(label) ? label : otherwise);

export const tripView = (t: TripRow, packWh: number | null = null) => ({
  id: t.id, from: named(t.fromLabel, 'Start'), to: named(t.toLabel, 'End'), startedAt: t.startedAt.toISOString(), minutes: t.minutes, km: round1(t.km),
  chargeUsed: usedOn(t), wh: whOf(usedOn(t), packWh),
});

/** How much a full battery on this bike holds. */
async function packWhOf(bikeUnitId: string): Promise<number | null> {
  const unit = await prisma.bikeUnit.findUnique({ where: { id: bikeUnitId }, include: { bike: true } });
  return unit ? bikeSpecs(unit.bike).batteryWh : null;
}

type Ridden = Pick<TripRow, 'km' | 'minutes' | 'chargeUsed' | 'startCharge' | 'endCharge'>;
/** Battery used over several rides. Wh per km counts only the rides whose battery use is known. */
export function batteryTotals(trips: Ridden[], packWh: number | null) {
  const known = trips.filter((t) => usedOn(t) != null);
  const percent = known.length ? known.reduce((a, t) => a + usedOn(t)!, 0) : null;
  const wh = whOf(percent, packWh), km = known.reduce((a, t) => a + t.km, 0);
  return { chargeUsed: percent, wh, whPerKm: wh && km >= 1 ? round1(wh / km) : null };
}

/** The areas most ridden to or through, each counted once per ride. */
export function placesVisited(trips: { startedAt: Date; areas: string[] }[], limit = 10): { name: string; visits: number; lastAt: string }[] {
  const seen = new Map<string, { visits: number; last: Date }>();
  for (const t of trips) for (const name of new Set(t.areas)) {
    const p = seen.get(name);
    seen.set(name, { visits: (p?.visits ?? 0) + 1, last: p && p.last > t.startedAt ? p.last : t.startedAt });
  }
  return [...seen].map(([name, p]) => ({ name, visits: p.visits, lastAt: p.last.toISOString() }))
    .sort((a, b) => b.visits - a.visits || b.lastAt.localeCompare(a.lastAt)).slice(0, limit);
}

/** "2026-12" → the month's start and end in Lagos time; null when it isn't a month. */
export function lagosMonth(month: string): { from: Date; to: Date } | null {
  const m = /^(20\d\d)-(0[1-9]|1[0-2])$/.exec(month);
  if (!m) return null;
  const at = (add: number) => new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + add, 1) - 3600_000);
  return { from: at(0), to: at(1) };
}

/** One month of a rider's rides on this bike: totals, battery, places and every ride. */
export async function riderHistory(userId: string, bikeUnitId: string, wanted?: string | null, now = Date.now()) {
  const thisMonth = new Date(now + 3600_000).toISOString().slice(0, 7);
  const month = wanted && lagosMonth(wanted) ? wanted : thisMonth;
  const { from, to } = lagosMonth(month)!;
  const finished = { bikeUnitId, userId, endedAt: { not: null }, km: { gte: MIN_RIDE_KM } };
  const [trips, first, swaps, packWh] = await Promise.all([
    prisma.opsTrip.findMany({ where: { ...finished, startedAt: { gte: from, lt: to } }, orderBy: { startedAt: 'desc' }, take: 1000 }),
    prisma.opsTrip.findFirst({ where: finished, orderBy: { startedAt: 'asc' }, select: { startedAt: true } }),
    prisma.opsSwap.count({ where: { userId, status: 'complete', startedAt: { gte: from, lt: to } } }),
    packWhOf(bikeUnitId),
  ]);
  const km = trips.reduce((a, t) => a + t.km, 0);
  return {
    month, thisMonth, firstMonth: first ? new Date(first.startedAt.getTime() + 3600_000).toISOString().slice(0, 7) : thisMonth,
    rides: trips.length, km: round1(km), minutes: trips.reduce((a, t) => a + t.minutes, 0), swaps, co2Kg: co2SavedKg(km),
    ...batteryTotals(trips, packWh), places: placesVisited(trips), trips: trips.map((t) => tripView(t, packWh)),
  };
}

/** Kilometres per day for the last 7 days, oldest first, in Lagos time. */
export function kmByDay(trips: { startedAt: Date; km: number }[], now = Date.now()): { date: string; km: number }[] {
  const day = (ms: number) => new Date(ms + 3600_000).toISOString().slice(0, 10);
  const days = Array.from({ length: 7 }, (_, i) => day(now - (6 - i) * 86400_000));
  return days.map((date) => ({ date, km: round1(trips.filter((t) => day(t.startedAt.getTime()) === date).reduce((a, t) => a + t.km, 0)) }));
}

/** Kilometres this rider has ridden since midnight in Lagos, the ride in progress included. */
export async function riddenTodayKm(userId: string, bikeUnitId: string, odometerKm: number | null, now = Date.now()): Promise<number> {
  const from = new Date(new Date(now + 3600_000).setUTCHours(0, 0, 0, 0) - 3600_000);
  const trips = await prisma.opsTrip.findMany({ where: { userId, bikeUnitId, startedAt: { gte: from } }, select: { endedAt: true, km: true, startOdoKm: true } });
  return round1(trips.reduce((sum, t) => {
    if (t.endedAt) return t.km >= MIN_RIDE_KM ? sum + t.km : sum;
    return odometerKm != null && t.startOdoKm != null ? sum + Math.max(0, odometerKm - t.startOdoKm) : sum;
  }, 0));
}

export async function riderTrips(userId: string, bikeUnitId: string, before?: string | null) {
  const finished = { bikeUnitId, userId, endedAt: { not: null }, km: { gte: MIN_RIDE_KM } };
  const cursor = before ? new Date(before) : null;
  // From midnight in Lagos six days ago: the same seven days as the chart.
  const from = new Date(new Date(Date.now() + 3600_000).setUTCHours(0, 0, 0, 0) - 3600_000 - 6 * 86400_000);
  const [trips, week, swaps, packWh] = await Promise.all([
    prisma.opsTrip.findMany({ where: { ...finished, ...(cursor && !Number.isNaN(cursor.getTime()) ? { startedAt: { lt: cursor } } : {}) }, orderBy: { startedAt: 'desc' }, take: 31 }),
    prisma.opsTrip.findMany({ where: { ...finished, startedAt: { gte: from } }, select: { startedAt: true, km: true, minutes: true, chargeUsed: true, startCharge: true, endCharge: true } }),
    prisma.opsSwap.count({ where: { userId, status: 'complete', startedAt: { gte: from } } }),
    packWhOf(bikeUnitId),
  ]);
  const battery = batteryTotals(week, packWh);
  const km = week.reduce((a, t) => a + t.km, 0);
  return {
    weekKm: Math.round(km), weekMinutes: week.reduce((a, t) => a + t.minutes, 0), weekSwaps: swaps,
    weekChargeUsed: battery.chargeUsed, weekWh: battery.wh, weekCo2Kg: co2SavedKg(km), days: kmByDay(week),
    trips: trips.slice(0, 30).map((t) => tripView(t, packWh)), more: trips.length > 30,
  };
}

export async function riderTrip(userId: string, bikeUnitId: string, id: string) {
  const t = await prisma.opsTrip.findUnique({ where: { id } });
  if (!t || t.userId !== userId || t.bikeUnitId !== bikeUnitId || !t.endedAt) return null;
  const points = await prisma.opsTripPoint.findMany({ where: { tripId: id }, orderBy: { at: 'asc' }, select: { lat: true, lng: true, speedKmh: true, charge: true, at: true } });
  const [names, packWh] = await Promise.all([knownPlaces([...new Set(points.map(cellOf))]), packWhOf(bikeUnitId)]);
  const view = tripView(t, packWh);
  const step = Math.max(1, Math.ceil(points.length / 500)); // plenty for a phone map
  return {
    ...view, endedAt: t.endedAt.toISOString(),
    avgKmh: averageKmh(t.km, t.minutes), maxKmh: t.maxKmh == null ? null : Math.round(t.maxKmh),
    startCharge: t.startCharge, endCharge: t.endCharge, whPerKm: view.wh && t.km >= 1 ? round1(view.wh / t.km) : null, co2Kg: co2SavedKg(t.km),
    areas: areasAlong(points, names).map((a) => ({ ...a, wh: whOf(a.chargeUsed, packWh) })),
    points: points.filter((_, i) => i % step === 0 || i === points.length - 1).map((p) => ({ lat: p.lat, lng: p.lng, speedKmh: p.speedKmh, charge: p.charge, at: p.at.toISOString() })),
  };
}
