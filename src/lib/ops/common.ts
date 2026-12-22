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

export const MODE_NAMES: Record<number, string> = { 1: 'Low', 2: 'Medium', 3: 'High', 4: 'Medium-high', 5: 'Super high', 255: 'Gear 0' };

/**
 * Who rides a bike unit now: the customer on its latest issued receipt (sale, BNPL or
 * ownership transfer). Reassignment in the finance app changes this answer.
 */
export async function currentRiderOf(bikeUnitId: string) {
  const r = await prisma.receipt.findFirst({
    where: { bikeUnitId, status: 'issued' },
    orderBy: { issuedAt: 'desc' },
    select: { userId: true, issuedAt: true, type: true },
  });
  return r;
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
