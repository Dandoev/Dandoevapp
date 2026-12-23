// ============================================================
// Looking after the bike: when the next service is due (by distance or time), bookings,
// what was done and what it cost, and the rider's own check of tyres, brakes, lights and
// chain (the bike has no sensors for those).
// ============================================================
import prisma from '../prisma';
import { currentRiderOf, openIncident } from './common';
import { getOpsSettings, type OpsSettings } from './settings';
import { alertRider } from './rider-push';
import { RiderControlError } from './rider-control';

export const SERVICE_TYPES = ['routine', 'brakes', 'tyres', 'battery', 'motor', 'other'] as const;
export const CHECK_ITEMS = ['tyres', 'brakes', 'lights', 'chain'] as const;
const OPEN = ['requested', 'booked'];
const DAY = 86400_000;

export interface ServiceDue { status: 'ok' | 'soon' | 'due'; nextKm: number; kmLeft: number | null; nextOn: string }

/** Due by distance or by date, whichever comes first, counted from the last service (or handover). */
export function serviceDue(odometerKm: number | null, last: { km: number; at: Date }, s: OpsSettings['service'], now = Date.now()): ServiceDue {
  const nextKm = Math.round(last.km + s.intervalKm);
  const nextOn = new Date(last.at.getTime() + s.intervalDays * DAY);
  const kmLeft = odometerKm == null ? null : Math.round(nextKm - odometerKm);
  const daysLeft = (nextOn.getTime() - now) / DAY;
  const status = (kmLeft != null && kmLeft <= 0) || daysLeft <= 0 ? 'due' : (kmLeft != null && kmLeft <= s.remindBeforeKm) || daysLeft <= 7 ? 'soon' : 'ok';
  return { status, nextKm, kmLeft, nextOn: nextOn.toISOString() };
}

async function lastService(bikeUnitId: string, handover: Date) {
  const done = await prisma.opsService.findFirst({ where: { bikeUnitId, status: 'done', type: 'routine' }, orderBy: { completedAt: 'desc' } });
  return { km: done?.odometerKm ?? 0, at: done?.completedAt ?? handover, recorded: !!done };
}

type Row = NonNullable<Awaited<ReturnType<typeof prisma.opsService.findFirst>>>;
const view = (x: Row) => ({
  id: x.id, status: x.status, type: x.type, note: x.note, preferredOn: x.preferredOn?.toISOString() ?? null, scheduledAt: x.scheduledAt?.toISOString() ?? null,
  place: x.place, odometerKm: x.odometerKm, workDone: x.workDone, cost: x.cost == null ? null : Number(x.cost), completedAt: x.completedAt?.toISOString() ?? null,
});

export async function riderService(userId: string, bikeUnitId: string) {
  const [s, d, rider, booking, history, check] = await Promise.all([
    getOpsSettings(),
    prisma.opsDevice.findUnique({ where: { bikeUnitId } }),
    currentRiderOf(bikeUnitId),
    prisma.opsService.findFirst({ where: { bikeUnitId, status: { in: OPEN } }, orderBy: { createdAt: 'desc' } }),
    prisma.opsService.findMany({ where: { bikeUnitId, status: 'done' }, orderBy: { completedAt: 'desc' }, take: 50 }),
    prisma.opsBikeCheck.findFirst({ where: { bikeUnitId, userId }, orderBy: { at: 'desc' } }),
  ]);
  const last = await lastService(bikeUnitId, rider?.issuedAt ?? new Date());
  return {
    odometerKm: d?.odometerKm ?? null,
    due: serviceDue(d?.odometerKm ?? null, last, s.service), everyKm: s.service.intervalKm, everyDays: s.service.intervalDays, place: s.service.place || null,
    lastServiceAt: last.recorded ? last.at.toISOString() : null,
    fault: d?.lastFault ? { code: d.lastFault, at: d.lastFaultAt?.toISOString() ?? null } : null,
    motorReporting: !!d?.lastSeenAt,
    check: check ? { at: check.at.toISOString(), items: check.items, note: check.note } : null,
    booking: booking ? view(booking) : null,
    history: history.map(view),
  };
}

const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

export async function bookService(userId: string, bikeUnitId: string, b: { type?: unknown; note?: unknown; preferredOn?: unknown }) {
  const type = SERVICE_TYPES.find((t) => t === b.type);
  if (!type) throw new RiderControlError('Choose what the bike needs.', 400, 'unknown');
  const day = typeof b.preferredOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.preferredOn) ? new Date(`${b.preferredOn}T08:00:00Z`) : null;
  if (!day || Number.isNaN(day.getTime()) || day.getTime() < Date.now() - DAY || day.getTime() > Date.now() + 60 * DAY) throw new RiderControlError('Choose a day in the next two months.', 400, 'bad_date');
  if (await prisma.opsService.count({ where: { bikeUnitId, status: { in: OPEN } } })) throw new RiderControlError('You already have a service request. Cancel it to make a new one.', 409, 'already_booked');
  const d = await prisma.opsDevice.findUnique({ where: { bikeUnitId }, select: { odometerKm: true } });
  await prisma.opsService.create({ data: { bikeUnitId, userId, type, note: text(b.note, 300), preferredOn: day, odometerKm: d?.odometerKm, createdBy: userId } });
}

export async function cancelService(userId: string, bikeUnitId: string) {
  const r = await prisma.opsService.updateMany({ where: { bikeUnitId, status: { in: OPEN } }, data: { status: 'cancelled' } });
  if (!r.count) throw new RiderControlError('There is no service request to cancel.', 404, 'not_found');
  await prisma.auditLog.create({ data: { userId, action: 'rider_service_cancelled', resource: 'bike_unit', resourceId: bikeUnitId, details: 'Cancelled in the rider app' } });
}

export async function saveCheck(userId: string, bikeUnitId: string, b: { items?: unknown; note?: unknown }) {
  const given = (b.items && typeof b.items === 'object' ? b.items : {}) as Record<string, unknown>;
  const items: Record<string, 'ok' | 'problem'> = {};
  for (const k of CHECK_ITEMS) {
    if (given[k] !== 'ok' && given[k] !== 'problem') throw new RiderControlError('Answer every question first.', 400, 'incomplete');
    items[k] = given[k];
  }
  const note = text(b.note, 300);
  await prisma.opsBikeCheck.create({ data: { bikeUnitId, userId, items, note } });
  const bad = CHECK_ITEMS.filter((k) => items[k] === 'problem');
  if (bad.length) {
    const unit = await prisma.bikeUnit.findUnique({ where: { id: bikeUnitId }, select: { chassisNumber: true } });
    await openIncident({ severity: bad.includes('brakes') ? 'high' : 'medium', kind: 'rider_check', title: `Rider found a problem: ${bad.join(', ')} · ${unit?.chassisNumber ?? ''}`, details: note ?? undefined, assetType: 'bike', assetId: bikeUnitId });
  }
}

const REMIND_TITLE = 'Service due';
/** Once per service interval, and only when staff have switched reminders on. */
export async function sweepServiceReminders(now = Date.now()) {
  const s = await getOpsSettings();
  if (!s.service.remind) return;
  const devices = await prisma.opsDevice.findMany({ where: { bikeUnitId: { not: null }, odometerKm: { not: null } }, select: { bikeUnitId: true, odometerKm: true } });
  for (const d of devices) {
    const rider = await currentRiderOf(d.bikeUnitId!);
    if (!rider) continue;
    const last = await lastService(d.bikeUnitId!, rider.issuedAt);
    const due = serviceDue(d.odometerKm, last, s.service, now);
    if (due.status === 'ok') continue;
    if (await prisma.opsService.count({ where: { bikeUnitId: d.bikeUnitId!, status: { in: OPEN } } })) continue;
    if (await prisma.opsRiderAlert.count({ where: { userId: rider.userId, kind: 'service', title: REMIND_TITLE, createdAt: { gte: last.at } } })) continue;
    await alertRider({
      userId: rider.userId, kind: 'service', title: REMIND_TITLE, action: 'open_service',
      body: due.kmLeft != null && due.kmLeft > 0 ? `Your bike is due a service in about ${due.kmLeft} km. Book a day in the app.` : 'Your bike is due a service. Book a day in the app.',
    });
  }
}

// ---------------- Admin ----------------
export async function listServices(status: string) {
  const where = status === 'open' ? { status: { in: OPEN } } : status && status !== 'all' ? { status } : {};
  const [rows, groups] = await Promise.all([
    prisma.opsService.findMany({ where, orderBy: [{ createdAt: 'desc' }], take: 200 }),
    prisma.opsService.groupBy({ by: ['status'], _count: true }),
  ]);
  const units = new Map((await prisma.bikeUnit.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.bikeUnitId))] } }, select: { id: true, chassisNumber: true, bike: { select: { name: true } } } })).map((u) => [u.id, u]));
  const users = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId).filter((x): x is string => !!x))] } }, select: { id: true, firstName: true, lastName: true, phone: true } })).map((u) => [u.id, u]));
  return {
    counts: Object.fromEntries(groups.map((g) => [g.status, g._count])),
    services: rows.map((r) => {
      const u = r.userId ? users.get(r.userId) : null;
      return { ...view(r), createdAt: r.createdAt.toISOString(), bikeUnitId: r.bikeUnitId, chassis: units.get(r.bikeUnitId)?.chassisNumber ?? '—', model: units.get(r.bikeUnitId)?.bike.name ?? '', rider: u ? `${u.firstName} ${u.lastName ?? ''}`.trim() : null, phone: u?.phone ?? null };
    }),
  };
}
