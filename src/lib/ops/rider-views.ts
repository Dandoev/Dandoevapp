// ============================================================
// What the rider app may see (BRD BIKE-01, BAT-01, BAT-07, SWAP-02, GPS-02, ROAD-03).
// Shapes match rider-app/lib/core/network/mock_backend.dart exactly. Battery health
// (SOH) is for admin only (owner's decision, 28 Dec 2026); riders see the charge cycles of the
// battery in their own bike. Serials, custody and other riders' data never leave these functions.
// ============================================================
import prisma from '../prisma';
import { bikeSpecs } from '../bike-specs';
import { connectionOf, distanceM, hoursLabel, isOpenNow, MODE_NAMES, speedNow } from './common';
import { getOpsSettings, priceFor } from './settings';
import { riderPhotoPath } from '../bike-badge';
import { viewableUrl } from '../storage';
import { controlBlock } from './rider-control';
import { riderEmergencyBrief } from './emergency';
import { riddenTodayKm, tripView } from './trips';

type DoorView = 'ready' | 'charging' | 'empty' | 'out';

/** Is the pack in this door one we'd hand to a rider? (BAT-04: unsafe packs are never offered.) */
async function doorViews(cabinetId: string) {
  const s = await getOpsSettings();
  const doors = await prisma.opsCabinetDoor.findMany({ where: { cabinetId }, orderBy: { number: 'asc' } });
  const serials = doors.map((d) => d.batterySerial).filter((x): x is string => !!x);
  const packs = await prisma.opsBattery.findMany({ where: { serial: { in: serials } } });
  const bySerial = new Map(packs.map((p) => [p.serial, p]));
  return doors.map((d) => {
    let v: DoorView;
    if (d.outOfService || d.state === 3) v = 'out';
    else if (!d.batterySerial || d.state === 2) v = 'empty';
    else {
      const p = bySerial.get(d.batterySerial);
      const ready = !!p && p.status !== 'quarantined' && p.status !== 'repair' && p.status !== 'retired'
        && (p.soc ?? 0) >= s.battery.readyMinSoc
        && (p.tempCell == null || p.tempCell <= s.battery.readyMaxTempC)
        && (p.soh == null || p.soh >= s.battery.readyMinSoh);
      v = ready ? 'ready' : p?.status === 'quarantined' ? 'out' : 'charging';
    }
    return { number: d.number, view: v, serial: d.batterySerial };
  });
}

/**
 * The rider's own profile photo as a private link. The app reads the bike every 10 seconds, so the
 * link (good for an hour) is kept for 50 minutes instead of being signed again each time.
 */
const photoLinks = new Map<string, { url: string; until: number }>();
async function profilePhotoLink(stored: string | null | undefined): Promise<string | null> {
  if (!stored) return null;
  const kept = photoLinks.get(stored);
  if (kept && kept.until > Date.now()) return kept.url;
  const url = await viewableUrl(stored, 3600).catch(() => null);
  if (photoLinks.size > 2000) photoLinks.clear();
  if (url) photoLinks.set(stored, { url, until: Date.now() + 50 * 60_000 });
  return url;
}

export async function riderBike(userId: string, bikeUnitId: string) {
  const unit = await prisma.bikeUnit.findUnique({ where: { id: bikeUnitId }, include: { bike: true, opsDevice: true } });
  if (!unit) throw new Error('Bike not found');
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, profileImageUrl: true } });
  const d = unit.opsDevice;
  const lastSeenAt = d?.lastSeenAt ?? null;
  const connection = connectionOf(lastSeenAt);
  const charge = d?.chargePercent ?? null;
  const limits = (d?.speedLimits as { low?: number; medium?: number; high?: number } | null) ?? null;
  const speedLimit = d?.mode && limits ? ({ 1: limits.low, 2: limits.medium, 3: limits.high } as Record<number, number | undefined>)[d.mode] ?? null : null;

  const nearest = d?.lat != null && d?.lng != null ? await nearestStations(d.lat, d.lng, 1) : [];
  const n = nearest[0];
  // Cycles are read by a swap cabinet, so they date from when this pack was last in one.
  const [pack, lastTrip, photo, emergency, unreadAlerts, todayKm, riderPhoto] = await Promise.all([
    prisma.opsBattery.findFirst({ where: { bikeUnitId }, orderBy: { updatedAt: 'desc' }, select: { cycles: true } }),
    prisma.opsTrip.findFirst({ where: { bikeUnitId, userId, endedAt: { not: null }, km: { gte: 0.1 } }, orderBy: { startedAt: 'desc' } }),
    riderPhotoPath(unit.bike).catch(() => null),
    riderEmergencyBrief(userId),
    prisma.opsRiderAlert.count({ where: { userId, readAt: null } }),
    riddenTodayKm(userId, bikeUnitId, d?.odometerKm ?? null),
    profilePhotoLink(user?.profileImageUrl),
  ]);
  const block = d ? controlBlock(d.locked ? 'unlock' : 'lock', d) : null;
  return {
    model: unit.bike.name,
    chassis: unit.chassisNumber,
    riderFirstName: user?.firstName ?? '',
    riderPhotoUrl: riderPhoto, // the one they set in the DandoEv app; null if none
    connection,
    lastSeenAt: (lastSeenAt ?? unit.updatedAt).toISOString(),
    chargePercent: charge,
    rangeKm: charge != null && unit.bike.rangeKm ? Math.round((unit.bike.rangeKm * charge) / 100) : null,
    odometerKm: d?.odometerKm ?? null,
    todayKm, // the ride in progress included
    mode: d?.mode ?? null,
    modeName: d?.mode ? MODE_NAMES[d.mode] ?? null : null,
    speedLimitKmh: speedLimit ?? null,
    locked: d?.locked ?? false,
    lockedBy: d?.staffHold ? 'staff' : d?.lockedBy ?? null,
    // Why the lock button can't be used now, or null when it can.
    lockBlock: d ? block : { code: 'no_device', message: 'This bike has no tracker fitted, so it can’t be locked from the app.' },
    stolen: !!d?.lostAt,
    emergency, // { id, source: sos | fall, status: asking | active, at, contactTold, teamTold } or null
    unreadAlerts,
    alarmOn: d?.alarmOn ?? null,
    charging: d?.charging ?? false,
    speedKmh: speedNow(d?.speedKmh, d?.speedAt, lastSeenAt),
    batteryVolts: d?.batteryVolts || null, // 0 means the controller had no reading
    batteryCycles: pack?.cycles ?? null, // full charges used so far
    photoUrl: photo, // on this server
    lastTrip: lastTrip ? tripView(lastTrip, bikeSpecs(unit.bike).batteryWh) : null,
    // The bike as sold: this unit's colour and motor number, and the model's rated figures.
    specs: {
      ...bikeSpecs(unit.bike), // battery, tyres, brakes, dashboard, load, extras
      weightKg: unit.bike.weight == null ? null : Number(unit.bike.weight), chargingHours: unit.bike.chargingTime == null ? null : Number(unit.bike.chargingTime),
      colour: unit.color, motorNumber: unit.motorNumber, motorW: unit.bike.motorPower,
      topSpeedKmh: unit.bike.topSpeed, fullRangeKm: unit.bike.rangeKm, warranty: unit.bike.warranty,
    },
    position: d?.lat != null ? { lat: d.lat, lng: d.lng, accuracyM: d.hdop != null ? Math.round(d.hdop * 5) : null, at: (d.fixAt ?? lastSeenAt ?? new Date()).toISOString() } : null,
    nearestStation: n ? { id: n.id, name: n.name, distanceKm: n.distanceKm, ready: n.ready, openUntil: n.open && n.openFrom !== n.openTo ? n.openTo : null } : null,
  };
}

export async function nearestStations(lat: number | null, lng: number | null, limit = 20) {
  // Yunku cabinets arrive in maintenance and stay out of sight until staff have checked them.
  const cabinets = await prisma.opsCabinet.findMany({ where: { NOT: { provider: 'yunku', maintenance: true } }, orderBy: { name: 'asc' } });
  const rows = await Promise.all(cabinets.map(async (c) => {
    const doors = await doorViews(c.id);
    const open = !c.maintenance && isOpenNow(c.openFrom, c.openTo) && c.online;
    return {
      id: c.id, name: c.name, address: c.address, lat: c.lat, lng: c.lng,
      distanceKm: lat != null && lng != null ? Math.round(distanceM(lat, lng, c.lat, c.lng) / 100) / 10 : 0,
      open, openFrom: c.openFrom, openTo: c.openTo, hours: hoursLabel(c.openFrom, c.openTo),
      ready: open ? doors.filter((x) => x.view === 'ready').length : 0,
      doors: c.doors,
      updatedAt: (c.lastSeenAt ?? c.updatedAt).toISOString(),
      doorStates: doors.map((x) => x.view),
      // Two cabinet makers: these run on their own code, so the rider needn't pick a door.
      cardTap: c.provider === 'yunku',
    };
  }));
  return rows.sort((a, b) => a.distanceKm - b.distanceKm).slice(0, limit);
}

export async function riderStations(bikeUnitId: string) {
  const d = await prisma.opsDevice.findUnique({ where: { bikeUnitId } });
  const [list, settings, cards, pack] = await Promise.all([
    nearestStations(d?.lat ?? null, d?.lng ?? null), getOpsSettings(), prisma.opsNfcCard.count({ where: { bikeUnitId, active: true } }),
    prisma.opsBattery.findFirst({ where: { bikeUnitId }, orderBy: { updatedAt: 'desc' }, select: { soc: true } }),
  ]);
  const percent = d?.chargePercent ?? pack?.soc ?? null;
  const cardTap = settings.swap.cardTap && cards > 0;
  return {
    stations: list.map(({ openFrom: _f, openTo, ...s }) => ({ ...s, cardTap: s.cardTap && cardTap, openUntil: s.open && _f !== openTo ? openTo : null })),
    yourChargePercent: percent, yourPrice: priceFor(percent, settings.pricing.bands), prices: settings.pricing.bands,
  };
}

export async function riderStation(bikeUnitId: string, cabinetId: string) {
  const d = await prisma.opsDevice.findUnique({ where: { bikeUnitId } });
  const list = await nearestStations(d?.lat ?? null, d?.lng ?? null, 1000);
  const s = list.find((x) => x.id === cabinetId);
  if (!s) return null;
  const settings = await getOpsSettings();
  const cards = await prisma.opsNfcCard.count({ where: { bikeUnitId, active: true } });
  const { openFrom: f, openTo, ...rest } = s;
  return {
    ...rest,
    cardTap: rest.cardTap && settings.swap.cardTap && cards > 0,
    openUntil: s.open && f !== openTo ? openTo : null,
    yourChargePercent: d?.chargePercent ?? null,
    yourPrice: priceFor(d?.chargePercent, settings.pricing.bands),
    prices: settings.pricing.bands,
  };
}

/** Finished swaps, newest first, with what each one cost. */
export async function riderSwaps(userId: string) {
  const swaps = await prisma.opsSwap.findMany({ where: { userId, status: 'complete' }, include: { cabinet: { select: { name: true } } }, orderBy: { startedAt: 'desc' }, take: 50 });
  return {
    swaps: swaps.map((s) => ({
      id: s.id, number: s.number, stationName: s.cabinet.name, at: (s.completedAt ?? s.startedAt).toISOString(),
      returnedChargePercent: s.returnedSoc, newChargePercent: s.issuedSoc,
      charged: s.paymentStatus === 'paid' ? Number(s.price ?? 0) : 0,
      owed: s.paymentStatus === 'failed' ? Number(s.price ?? 0) : 0,
    })),
  };
}

export async function riderAlerts(userId: string) {
  const alerts = await prisma.opsRiderAlert.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 50 });
  // Road alerts disappear once the hazard is resolved or expired (ROAD-03).
  const hazardIds = alerts.map((a) => a.hazardId).filter((x): x is string => !!x);
  const live = new Set((await prisma.opsHazard.findMany({
    where: { id: { in: hazardIds }, status: 'active', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    select: { id: true },
  })).map((h) => h.id));
  return {
    alerts: alerts
      .filter((a) => !a.hazardId || live.has(a.hazardId))
      .map((a) => ({ id: a.id, kind: a.kind, title: a.title, body: a.body, at: a.createdAt.toISOString(), unread: !a.readAt, action: a.action })),
  };
}

export async function markAlertsRead(userId: string) {
  await prisma.opsRiderAlert.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });
}

const HAZARD_TYPES = ['crash', 'obstruction', 'road_closed', 'flooding', 'other'] as const;

const HAZARD_TITLE: Record<string, string> = { crash: 'Crash', obstruction: 'Obstruction', road_closed: 'Road closed', flooding: 'Flooding', other: 'Road hazard' };

/** Hazards staff have approved and that are still live, for the map. Never who reported them. */
export async function riderHazards() {
  const rows = await prisma.opsHazard.findMany({
    where: { status: 'active', OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    select: { id: true, type: true, note: true, lat: true, lng: true, radiusM: true, createdAt: true },
    orderBy: { createdAt: 'desc' }, take: 200,
  });
  return { hazards: rows.map((h) => ({ id: h.id, type: h.type, title: HAZARD_TITLE[h.type] ?? HAZARD_TITLE.other, note: h.note, lat: h.lat, lng: h.lng, radiusM: h.radiusM, at: h.createdAt.toISOString() })) };
}

export async function createHazard(userId: string, body: { type?: string; lat?: number; lng?: number; note?: string | null; hasPhoto?: boolean }) {
  if (!HAZARD_TYPES.includes(body.type as (typeof HAZARD_TYPES)[number])) throw new Error('Choose what is on the road.');
  if (typeof body.lat !== 'number' || typeof body.lng !== 'number' || Math.abs(body.lat) > 90 || Math.abs(body.lng) > 180) throw new Error("We couldn't read your location.");
  const h = await prisma.opsHazard.create({
    data: { userId, type: body.type!, lat: body.lat, lng: body.lng, note: body.note?.slice(0, 140) || null, hasPhoto: !!body.hasPhoto },
  });
  return { id: h.id, status: 'in_review' };
}
