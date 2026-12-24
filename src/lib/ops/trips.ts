// ============================================================
// Rides. A ride starts when the bike is unlocked (or moves again after a long stop) and ends
// when it's locked or has stood still for 15 minutes. While it's open, each GPS fix that
// moved is kept, so the rider can see where they went (BRD GPS-02: their own rides only).
// ============================================================
import prisma from '../prisma';
import { currentRiderOf, distanceM } from './common';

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
  const km = d.odometerKm != null && trip.startOdoKm != null
    ? Math.max(0, d.odometerKm - trip.startOdoKm)
    : trailKm(await prisma.opsTripPoint.findMany({ where: { tripId: trip.id }, orderBy: { at: 'asc' }, select: { lat: true, lng: true } }));
  await prisma.opsTrip.update({
    where: { id: trip.id },
    data: { endedAt, km, minutes: Math.round((endedAt.getTime() - trip.startedAt.getTime()) / 60_000), endCharge: d.chargePercent, toLabel: await placeLabel(d.lat, d.lng) },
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

/** Ends rides on bikes that have stood still for a while without being locked. */
export async function sweepTrips(now = Date.now()) {
  const open = await prisma.opsTrip.findMany({ where: { endedAt: null }, select: { bikeUnitId: true } });
  if (!open.length) return;
  const still = await prisma.opsDevice.findMany({
    where: { bikeUnitId: { in: open.map((t) => t.bikeUnitId) }, stoppedSince: { lt: new Date(now - RIDE_GAP_MIN * 60_000) } },
  });
  for (const d of still) await endTrip(d);
}

type TripRow = {
  id: string; startedAt: Date; endedAt: Date | null; km: number; minutes: number; fromLabel: string | null; toLabel: string | null;
  maxKmh: number | null; startCharge: number | null; endCharge: number | null;
};

export const tripView = (t: TripRow) => ({
  id: t.id, from: t.fromLabel ?? 'Start', to: t.toLabel ?? 'End', startedAt: t.startedAt.toISOString(), minutes: t.minutes, km: round1(t.km),
});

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
  const [trips, week, swaps] = await Promise.all([
    prisma.opsTrip.findMany({ where: { ...finished, ...(cursor && !Number.isNaN(cursor.getTime()) ? { startedAt: { lt: cursor } } : {}) }, orderBy: { startedAt: 'desc' }, take: 31 }),
    prisma.opsTrip.findMany({ where: { ...finished, startedAt: { gte: from } }, select: { startedAt: true, km: true, minutes: true } }),
    prisma.opsSwap.count({ where: { userId, status: 'complete', startedAt: { gte: from } } }),
  ]);
  const km = week.reduce((a, t) => a + t.km, 0);
  return {
    weekKm: Math.round(km), weekMinutes: week.reduce((a, t) => a + t.minutes, 0), weekSwaps: swaps,
    weekCo2Kg: co2SavedKg(km), days: kmByDay(week),
    trips: trips.slice(0, 30).map(tripView), more: trips.length > 30,
  };
}

export async function riderTrip(userId: string, bikeUnitId: string, id: string) {
  const t = await prisma.opsTrip.findUnique({ where: { id } });
  if (!t || t.userId !== userId || t.bikeUnitId !== bikeUnitId || !t.endedAt) return null;
  const points = await prisma.opsTripPoint.findMany({ where: { tripId: id }, orderBy: { at: 'asc' }, select: { lat: true, lng: true, speedKmh: true, at: true } });
  const step = Math.max(1, Math.ceil(points.length / 500)); // plenty for a phone map
  return {
    ...tripView(t), endedAt: t.endedAt.toISOString(),
    avgKmh: averageKmh(t.km, t.minutes), maxKmh: t.maxKmh == null ? null : Math.round(t.maxKmh),
    chargeUsed: chargeUsed(t.startCharge, t.endCharge), co2Kg: co2SavedKg(t.km),
    points: points.filter((_, i) => i % step === 0 || i === points.length - 1).map((p) => ({ lat: p.lat, lng: p.lng, speedKmh: p.speedKmh, at: p.at.toISOString() })),
  };
}
