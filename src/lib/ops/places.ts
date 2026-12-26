// ============================================================
// Area names for rides ("Yaba", "Ikeja GRA") from Google's Geocoding API.
// The map is cut into squares about 550 m wide; each square is looked up once and kept, so a
// city soon costs nothing. Google is sent the middle of the square only: never the exact spot,
// the time, the bike or the rider.
// ============================================================
import prisma from '../prisma';
import logger from '../logger';
import { geocodingKey } from '../address-check';

const CELL = 0.005;
export type Spot = { lat: number; lng: number };

const index = (n: number) => Math.floor(n / CELL + 1e-9);
export const cellOf = (p: Spot) => `${index(p.lat)}:${index(p.lng)}`;
export function cellCentre(cell: string): Spot {
  const [a, b] = cell.split(':').map(Number);
  return { lat: Number(((a + 0.5) * CELL).toFixed(4)), lng: Number(((b + 0.5) * CELL).toFixed(4)) };
}

type Part = { long_name: string; types: string[] };
/** The name a rider would use: the neighbourhood first, then wider. */
export function areaName(results: { address_components: Part[] }[]): string | null {
  for (const type of ['neighborhood', 'sublocality_level_1', 'sublocality', 'locality', 'administrative_area_level_2']) {
    for (const r of results) {
      const part = r.address_components?.find((c) => c.types.includes(type));
      if (part?.long_name) return part.long_name.slice(0, 80);
    }
  }
  return null;
}

/** Names already looked up. A square Google has no name for is in the map as null. */
export async function knownPlaces(cells: string[]): Promise<Map<string, string | null>> {
  if (!cells.length) return new Map();
  const rows = await prisma.opsPlace.findMany({ where: { cell: { in: [...new Set(cells)] } } });
  return new Map(rows.map((r) => [r.cell, r.name]));
}

/** After a refusal (no key, over quota) wait before asking again. */
const RETRY_MS = 10 * 60_000;
let pausedUntil = 0;

/** Looks up squares not seen before. False when Google couldn't be asked, so the caller tries later. */
export async function learnPlaces(cells: string[]): Promise<boolean> {
  const known = await knownPlaces(cells);
  const missing = [...new Set(cells)].filter((c) => !known.has(c));
  if (!missing.length) return true;
  if (Date.now() < pausedUntil) return false;
  try {
    const key = await geocodingKey();
    if (!key) throw new Error('No Google key set');
    for (const cell of missing) {
      const at = cellCentre(cell);
      const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
      url.searchParams.set('latlng', `${at.lat},${at.lng}`);
      url.searchParams.set('key', key);
      const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
      const body = (await res.json()) as { status: string; results?: { address_components: Part[] }[] };
      if (body.status !== 'OK' && body.status !== 'ZERO_RESULTS') throw new Error(`Google answered ${body.status}`);
      const name = areaName(body.results ?? []);
      await prisma.opsPlace.upsert({ where: { cell }, create: { cell, name }, update: { name } });
    }
    return true;
  } catch (e) {
    pausedUntil = Date.now() + RETRY_MS;
    logger.warn({ error: (e as Error).message }, 'Area names for rides could not be looked up');
    return false;
  }
}
