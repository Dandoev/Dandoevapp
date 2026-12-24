// Small helpers shared by the rider API, the admin operations API and the device gateway.
import crypto from 'crypto';
import prisma from '../prisma';

/** Metres between two points (haversine). */
export function distanceM(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat), dLng = toRad(bLng - aLng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

export const sha256 = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/** Lagos time "HH:MM" now (UTC+1, no daylight saving). */
export function lagosHHMM(d = new Date()): string {
  const l = new Date(d.getTime() + 3600_000);
  return `${String(l.getUTCHours()).padStart(2, '0')}:${String(l.getUTCMinutes()).padStart(2, '0')}`;
}

/** Is a cabinet open to riders now? openFrom == openTo means 24 hours. */
export function isOpenNow(openFrom: string, openTo: string, d = new Date()): boolean {
  if (openFrom === openTo) return true;
  const now = lagosHHMM(d);
  return openFrom < openTo ? now >= openFrom && now < openTo : now >= openFrom || now < openTo;
}

export const hoursLabel = (openFrom: string, openTo: string) => (openFrom === openTo ? 'Open 24 hours' : `${openFrom} – ${openTo}`);

/** "Live" if heard from in 5 min, "stale" within an hour, else "offline" (BRD NFR-04). */
export function connectionOf(lastSeenAt: Date | null | undefined, now = Date.now()): 'live' | 'stale' | 'offline' {
  if (!lastSeenAt) return 'offline';
  const age = now - lastSeenAt.getTime();
  return age < 5 * 60_000 ? 'live' : age < 60 * 60_000 ? 'stale' : 'offline';
}

/**
 * The bike's speed now, or null when we can't say. A riding bike reports every few seconds, so a
 * speed over a minute old isn't "now". A parked one sends only heartbeats: if it last reported 0
 * and is still online, it is still standing.
 */
export function speedNow(speedKmh: number | null | undefined, speedAt: Date | null | undefined, lastSeenAt: Date | null | undefined, now = Date.now()): number | null {
  if (speedKmh == null || !speedAt) return null;
  if (now - speedAt.getTime() <= 60_000) return Math.round(speedKmh);
  return speedKmh === 0 && connectionOf(lastSeenAt, now) === 'live' ? 0 : null;
}

export const MODE_NAMES: Record<number, string> = { 1: 'Low', 2: 'Medium', 3: 'High', 4: 'Medium-high', 5: 'Super high', 255: 'Gear 0' };

/**
 * Loans whose rider has (or is about to get) the bike. A defaulted one counts once the bike was
 * handed over: they still have it, and need the app to pay and to call for help. Taking the bike
 * back (its unit is no longer 'allocated') is what ends their access.
 */
const RIDING_LOAN_STATUSES = ['approved', 'active', 'completed', 'defaulted'] as const;

/** "lgx-ch4 cd0…" → "LGXCH4CD0…": how chassis numbers are compared everywhere. */
export const normalizeChassis = (raw: string) => raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

/**
 * The newest approved / active / completed loan with this chassis number, as staff typed it
 * at approval or handover, or else a defaulted one that was handed over. Compared ignoring
 * case, spaces and dashes.
 */
export async function loanByChassis(chassisRaw: string) {
  const chassis = normalizeChassis(chassisRaw);
  if (!chassis) return null;
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM loans
    WHERE upper(regexp_replace("chassisNumber", '[^A-Za-z0-9]', '', 'g')) = ${chassis}
      AND (status::text IN ('approved', 'active', 'completed') OR (status::text = 'defaulted' AND "disbursedAt" IS NOT NULL))
    ORDER BY (status::text = 'defaulted'), "approvedAt" DESC NULLS LAST, "createdAt" DESC
    LIMIT 1`;
  if (!rows[0]) return null;
  return prisma.loan.findFirst({
    where: { id: rows[0].id, status: { in: [...RIDING_LOAN_STATUSES] } },
    select: { id: true, userId: true, bikeId: true, status: true, approvedAt: true, createdAt: true },
  });
}

/**
 * Who rides a bike unit now: the customer on its latest issued receipt (sale, BNPL or
 * ownership transfer). Reassignment in the finance app changes this answer.
 * With no receipt yet, the customer on the loan that has this chassis number.
 */
export async function currentRiderOf(bikeUnitId: string) {
  const r = await prisma.receipt.findFirst({
    where: { bikeUnitId, status: 'issued' },
    orderBy: { issuedAt: 'desc' },
    select: { userId: true, issuedAt: true, type: true },
  });
  if (r) return r;
  const unit = await prisma.bikeUnit.findUnique({ where: { id: bikeUnitId }, select: { chassisNumber: true, status: true } });
  if (!unit || unit.status !== 'allocated') return null;
  const loan = await loanByChassis(unit.chassisNumber);
  if (!loan) return null;
  return {
    userId: loan.userId,
    issuedAt: loan.approvedAt ?? loan.createdAt,
    type: (loan.status === 'completed' ? 'ownership_transfer' : 'bnpl_sale') as 'ownership_transfer' | 'bnpl_sale',
  };
}

/** SWP-261216-0042 style numbers (Lagos date). */
export async function nextSwapNumber(): Promise<string> {
  const l = new Date(Date.now() + 3600_000);
  const day = `${String(l.getUTCFullYear()).slice(2)}${String(l.getUTCMonth() + 1).padStart(2, '0')}${String(l.getUTCDate()).padStart(2, '0')}`;
  const start = new Date(Date.UTC(l.getUTCFullYear(), l.getUTCMonth(), l.getUTCDate()) - 3600_000);
  const n = await prisma.opsSwap.count({ where: { startedAt: { gte: start } } });
  return `SWP-${day}-${String(n + 1).padStart(4, '0')}-${crypto.randomBytes(1).toString('hex').toUpperCase()}`;
}

export async function openIncident(data: { severity: 'high' | 'medium' | 'low'; kind: string; title: string; details?: string; assetType?: string; assetId?: string }) {
  // One open incident per asset and kind: repeats update the details instead of piling up.
  const existing = data.assetId
    ? await prisma.opsIncident.findFirst({ where: { kind: data.kind, assetId: data.assetId, status: { not: 'closed' } } })
    : null;
  if (existing) return prisma.opsIncident.update({ where: { id: existing.id }, data: { details: data.details ?? existing.details, title: data.title } });
  return prisma.opsIncident.create({ data });
}
