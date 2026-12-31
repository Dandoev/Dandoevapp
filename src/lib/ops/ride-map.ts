// ============================================================
// The small map beside each ride in the rider's list: a square picture with the route on it.
// Google is asked only for the plain background around the ride (its middle, rounded to about
// 100 m, and a zoom). The route is drawn here, so where the rider went is never sent to Google.
// ============================================================
import prisma from '../prisma';
import logger from '../logger';
import { googleMapsKey } from '../integration-settings';

const SIZE = 96; // Google's pixels; the picture is twice as sharp
const SCALE = 2;
const PADDING = 14;
const MAX_ZOOM = 15;

type Spot = { lat: number; lng: number };

/** Web Mercator, the projection Google's maps use: the whole world is 0 to 1 both ways. */
function world(p: Spot) {
  const s = Math.sin((p.lat * Math.PI) / 180);
  return { x: (p.lng + 180) / 360, y: 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI) };
}

/** Where to centre the map, how far to zoom, and the route in the picture's own pixels. */
export function frameRoute(points: Spot[]) {
  const mid = (v: number[]) => Number(((v.reduce((a, b) => Math.min(a, b)) + v.reduce((a, b) => Math.max(a, b))) / 2).toFixed(3));
  const centre = { lat: mid(points.map((p) => p.lat)), lng: mid(points.map((p) => p.lng)) };
  const c = world(centre);
  const away = points.map(world).map((p) => ({ x: p.x - c.x, y: p.y - c.y }));
  const furthest = away.reduce((m, p) => Math.max(m, Math.abs(p.x), Math.abs(p.y)), 0);
  const fits = furthest ? Math.floor(Math.log2((SIZE / 2 - PADDING) / (furthest * 256))) : MAX_ZOOM;
  const zoom = Math.max(1, Math.min(MAX_ZOOM, fits));
  const px = 256 * 2 ** zoom * SCALE;
  return { centre, zoom, line: away.map((p) => ({ x: (SIZE * SCALE) / 2 + p.x * px, y: (SIZE * SCALE) / 2 + p.y * px })) };
}

const LIGHT = ['feature:all|element:labels|visibility:off', 'feature:poi.business|visibility:off'];
const DARK = [ // the app's dark map colours
  'feature:all|element:labels|visibility:off', 'feature:all|element:geometry|color:0x1a1a1e',
  'feature:road|element:geometry|color:0x2a2a30', 'feature:water|element:geometry|color:0x1b2633',
];

/** How long to leave Google alone after it refuses, and after it was only slow or out of reach. */
const REFUSED_MS = 10 * 60_000, SLOW_MS = 30_000;
let pausedUntil = 0;

async function background(centre: Spot, zoom: number, dark: boolean): Promise<Buffer | null> {
  if (Date.now() < pausedUntil) return null;
  let why = 'No Google key set', pause = REFUSED_MS;
  // Either key may be limited to other Google services, so the second is tried too.
  const keys = new Set([await googleMapsKey('server'), await googleMapsKey('browser')]);
  for (const key of keys) {
    if (!key) continue;
    const url = new URL('https://maps.googleapis.com/maps/api/staticmap');
    url.searchParams.set('center', `${centre.lat},${centre.lng}`);
    url.searchParams.set('zoom', String(zoom));
    url.searchParams.set('size', `${SIZE}x${SIZE}`);
    url.searchParams.set('scale', String(SCALE));
    for (const s of dark ? DARK : LIGHT) url.searchParams.append('style', s);
    url.searchParams.set('key', key);
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (res.ok && res.headers.get('content-type')?.startsWith('image/')) return Buffer.from(await res.arrayBuffer());
      why = `Google answered ${res.status}`;
      pause = res.status >= 500 ? SLOW_MS : REFUSED_MS;
    } catch (e) {
      why = (e as Error).name; // never the address, which has the key in it
      pause = SLOW_MS;
    }
  }
  pausedUntil = Date.now() + pause;
  logger.warn({ why }, 'Map pictures for rides could not be fetched; is the Maps Static API on for the Google key?');
  return null;
}

export async function drawRoute(points: Spot[], dark: boolean): Promise<{ png: Buffer; onMap: boolean }> {
  const { centre, zoom, line } = frameRoute(points);
  const map = await background(centre, zoom, dark);
  const side = SIZE * SCALE;
  const brand = dark ? '#A9ABF0' : '#2E3192', edge = dark ? '#1a1a1e' : '#ffffff';
  const path = line.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const end = (p: { x: number; y: number }, fill: string) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="9" fill="${fill}" stroke="${brand}" stroke-width="5"/>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${side}" height="${side}"><g fill="none" stroke-linejoin="round" stroke-linecap="round">`
    + `<polyline points="${path}" stroke="${edge}" stroke-width="14"/><polyline points="${path}" stroke="${brand}" stroke-width="8"/></g>`
    + `${end(line[0], '#ffffff')}${end(line[line.length - 1], brand)}</svg>`;
  const { default: sharp } = await import('sharp');
  const base = map ? sharp(map) : sharp({ create: { width: side, height: side, channels: 3, background: dark ? '#1a1a1e' : '#edebe6' } });
  return { png: await base.composite([{ input: Buffer.from(svg) }]).png().toBuffer(), onMap: !!map };
}

const DAY_MS = 24 * 3600_000, KEEP = 500;
const kept = new Map<string, { png: Buffer; until: number }>();

/** The picture for one of the rider's own finished rides; null when there's no such ride or it has no route. */
export async function rideMap(userId: string, bikeUnitId: string, id: string, dark: boolean): Promise<Buffer | null> {
  const t = await prisma.opsTrip.findUnique({ where: { id }, select: { userId: true, bikeUnitId: true, endedAt: true } });
  if (!t || t.userId !== userId || t.bikeUnitId !== bikeUnitId || !t.endedAt) return null;
  const name = `${id}:${dark}`;
  const have = kept.get(name);
  if (have && have.until > Date.now()) return have.png;
  const points = await prisma.opsTripPoint.findMany({ where: { tripId: id }, orderBy: { at: 'asc' }, select: { lat: true, lng: true } });
  if (points.length < 2) return null;
  const { png, onMap } = await drawRoute(points, dark);
  if (onMap) {
    kept.delete(name);
    kept.set(name, { png, until: Date.now() + DAY_MS });
    if (kept.size > KEEP) kept.delete(kept.keys().next().value!);
  }
  return png;
}
