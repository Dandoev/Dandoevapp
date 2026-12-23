// ============================================================
// DandoEv badge on bike photos (Admin → Bikes → Photo badge).
//
// The badge is the logo, "DandoEv", the tagline and a QR code, laid out like the print on
// the bikes' batteries. Staff design it in the admin; their browser draws it to a PNG, so
// what they see is exactly what is stamped (the server needs no fonts). Each bike can have
// its own position, size and angle, because the battery sits differently in every photo.
//
// The original photos are never changed: the shop (website and app) gets
// /api/bikes/<id>/photo/<n>?v=<version>, which stamps the badge on the original when asked
// and keeps the result in memory. Changing the badge or a position changes the version,
// so phones and browsers fetch the new picture.
//
// Stored in system_configs: `bike_badge` (the design and default position) and
// `bike_badge:<bikeId>` (that bike's own position, or switched off).
// ============================================================
import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import { z } from 'zod';
import prisma from './prisma';
import logger from './logger';

const KEY = 'bike_badge';
const BIKE_PREFIX = 'bike_badge:';

export const placementSchema = z.object({
  /** Centre of the badge, in % of the photo's width and height. */
  x: z.number().min(0).max(100),
  y: z.number().min(0).max(100),
  /** Badge width, in % of the photo's width. */
  width: z.number().min(5).max(100),
  /** Turn, in degrees (negative turns it anticlockwise, like the battery print). */
  rotate: z.number().min(-180).max(180),
});
export type Placement = z.infer<typeof placementSchema>;

const PNG_DATA = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;

export const badgeSettingsSchema = z.object({
  enabled: z.boolean(),
  title: z.string().trim().max(40),
  tagline: z.string().trim().max(60),
  /** Logo drawn in the badge: /logo.png, an uploaded image (data URI), or empty for none. */
  logoUrl: z.string().trim().max(1_500_000).refine((v) => v === '' || v.startsWith('/') || /^data:image\/(png|jpeg|webp);base64,/.test(v) || /^https:\/\//.test(v), 'Logo must be an image.'),
  /** Draw the logo in the text colour (like the white print on the battery). */
  tintLogo: z.boolean(),
  /** Cut off the word under the standard logo, keeping the round emblem. */
  emblemOnly: z.boolean(),
  showQr: z.boolean(),
  qrUrl: z.string().trim().max(300),
  qrCaption: z.string().trim().max(40),
  color: z.enum(['white', 'black', 'brand']),
  /** The finished badge, drawn by the admin page. */
  badgePng: z.string().max(3_000_000).refine((v) => v === '' || PNG_DATA.test(v), 'The badge picture is not valid.'),
  placement: placementSchema,
  /** The bike whose photo shows on the app's welcome screen (null: the newest bike). */
  welcomeBikeId: z.string().uuid().nullable(),
});
export type BadgeSettings = z.infer<typeof badgeSettingsSchema> & { updatedAt: string };

export const DEFAULT_BADGE: BadgeSettings = {
  enabled: false,
  title: 'DandoEv',
  tagline: '...the future is here',
  logoUrl: '/logo.png',
  tintLogo: true,
  emblemOnly: true,
  showQr: true,
  qrUrl: 'https://dandoev.com',
  qrCaption: 'VISIT OUR SHOWROOM',
  color: 'white',
  badgePng: '',
  placement: { x: 50, y: 55, width: 30, rotate: 0 },
  welcomeBikeId: null,
  updatedAt: new Date(0).toISOString(),
};

export type BikeBadge = { placement?: Placement; off?: boolean };

async function readJson<T>(key: string): Promise<T | null> {
  const row = await prisma.systemConfig.findUnique({ where: { key } });
  if (!row?.value) return null;
  try { return JSON.parse(row.value) as T; } catch { return null; }
}
async function writeJson(key: string, value: unknown) {
  const v = JSON.stringify(value);
  await prisma.systemConfig.upsert({ where: { key }, create: { key, value: v }, update: { value: v } });
}

export async function getBadgeSettings(): Promise<BadgeSettings> {
  const saved = await readJson<Partial<BadgeSettings>>(KEY).catch(() => null);
  return { ...DEFAULT_BADGE, ...(saved ?? {}), placement: { ...DEFAULT_BADGE.placement, ...(saved?.placement ?? {}) } };
}

export async function saveBadgeSettings(input: z.infer<typeof badgeSettingsSchema>): Promise<BadgeSettings> {
  const s: BadgeSettings = { ...input, updatedAt: new Date().toISOString() };
  await writeJson(KEY, s);
  cache.clear();
  return s;
}

export async function getBikeBadges(bikeIds?: string[]): Promise<Record<string, BikeBadge>> {
  const rows = await prisma.systemConfig.findMany({
    where: bikeIds ? { key: { in: bikeIds.map((id) => BIKE_PREFIX + id) } } : { key: { startsWith: BIKE_PREFIX } },
    select: { key: true, value: true },
  });
  const out: Record<string, BikeBadge> = {};
  for (const r of rows) {
    try { out[r.key.slice(BIKE_PREFIX.length)] = JSON.parse(r.value) as BikeBadge; } catch { /* skip */ }
  }
  return out;
}

/** One bike: its own position, switched off, or (null) back to the default. */
export async function saveBikeBadge(bikeId: string, value: BikeBadge | null) {
  if (!value || (!value.placement && !value.off)) {
    await prisma.systemConfig.deleteMany({ where: { key: BIKE_PREFIX + bikeId } });
  } else {
    await writeJson(BIKE_PREFIX + bikeId, value);
  }
}

const shortHash = (s: string) => createHash('sha256').update(s).digest('base64url').slice(0, 10);

/** The badge position for this bike, or null when it shows no badge. */
function placementFor(s: BadgeSettings, own: BikeBadge | undefined): Placement | null {
  if (!s.enabled || !s.badgePng || own?.off) return null;
  return own?.placement ?? s.placement;
}

/**
 * The photo URLs the shop shows: the stamped version when the badge is on, the originals
 * otherwise. Takes bikes as they come from the database.
 */
export async function brandBikes<T extends { id: string; images: string[] }>(bikes: T[]): Promise<T[]> {
  if (!bikes.length) return bikes;
  try {
    const s = await getBadgeSettings();
    if (!s.enabled || !s.badgePng) return bikes;
    const own = await getBikeBadges(bikes.map((b) => b.id));
    return bikes.map((b) => {
      const p = placementFor(s, own[b.id]);
      if (!p || !b.images?.length) return b;
      return { ...b, images: b.images.map((img, i) => `/api/bikes/${b.id}/photo/${i}?v=${shortHash(`${s.updatedAt}|${JSON.stringify(p)}|${img}`)}`) };
    });
  } catch (error) {
    logger.warn({ error: (error as Error).message }, 'Bike badge skipped');
    return bikes;
  }
}

// ---- Stamping ----

const MAX_SOURCE_BYTES = 15 * 1024 * 1024;
const MAX_WIDTH = 1600;
const CACHE_SIZE = 60;
const cache = new Map<string, { body: Buffer; type: string }>();

async function loadSource(src: string): Promise<Buffer> {
  if (src.startsWith('/')) {
    const root = path.join(process.cwd(), 'public');
    const file = path.normalize(path.join(root, decodeURIComponent(src.split('?')[0])));
    if (!file.startsWith(root + path.sep)) throw new Error('Photo path is outside the public folder');
    return fs.readFile(file);
  }
  if (src.startsWith('data:image/')) return Buffer.from(src.split(',')[1] ?? '', 'base64');
  if (!/^https:\/\//i.test(src)) throw new Error('Unsupported photo address');
  const res = await fetch(src, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Photo download failed (${res.status})`);
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > MAX_SOURCE_BYTES) throw new Error('Photo is too large');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_SOURCE_BYTES) throw new Error('Photo is too large');
  return buf;
}

/** Stamp the badge on one photo. Throws when the photo can't be read (the route then sends the original). */
export async function stampPhoto(src: string, badgePng: string, p: Placement): Promise<{ body: Buffer; type: string }> {
  const { default: sharp } = await import('sharp');
  const photo = await sharp(await loadSource(src)).rotate().resize({ width: MAX_WIDTH, withoutEnlargement: true }).toBuffer({ resolveWithObject: true });
  const W = photo.info.width, H = photo.info.height;
  const hasAlpha = photo.info.channels === 4;

  const badgeWidth = Math.max(8, Math.round((W * p.width) / 100));
  let badge = await sharp(Buffer.from(badgePng.split(',')[1] ?? '', 'base64'))
    .resize({ width: badgeWidth })
    .rotate(p.rotate, { background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer({ resolveWithObject: true });
  // A turned badge can come out bigger than the photo: shrink it to fit.
  if (badge.info.width > W || badge.info.height > H) {
    badge = await sharp(badge.data).resize({ width: W, height: H, fit: 'inside' }).png().toBuffer({ resolveWithObject: true });
  }
  const bw = badge.info.width, bh = badge.info.height;
  const left = Math.min(Math.max(0, Math.round((W * p.x) / 100 - bw / 2)), W - bw);
  const top = Math.min(Math.max(0, Math.round((H * p.y) / 100 - bh / 2)), H - bh);

  const out = sharp(photo.data).composite([{ input: badge.data, left, top }]);
  return hasAlpha
    ? { body: await out.png({ compressionLevel: 9 }).toBuffer(), type: 'image/png' }
    : { body: await out.jpeg({ quality: 86, mozjpeg: true }).toBuffer(), type: 'image/jpeg' };
}

/** The stamped photo n of a bike, or null (bike/photo missing or no badge for it). */
export async function brandedPhoto(bikeId: string, index: number): Promise<{ body: Buffer; type: string } | { redirect: string } | null> {
  const bike = await prisma.bike.findUnique({ where: { id: bikeId }, select: { images: true } });
  const src = bike?.images?.[index];
  if (!src) return null;
  const s = await getBadgeSettings();
  const own = (await getBikeBadges([bikeId]))[bikeId];
  const p = placementFor(s, own);
  if (!p) return { redirect: src };

  const key = `${bikeId}:${index}:${shortHash(`${s.updatedAt}|${JSON.stringify(p)}|${src}`)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  try {
    const made = await stampPhoto(src, s.badgePng, p);
    if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value!);
    cache.set(key, made);
    return made;
  } catch (error) {
    logger.warn({ error: (error as Error).message, bikeId, index }, 'Bike badge could not be stamped; sending the original photo');
    return { redirect: src };
  }
}

/** Cuts off the empty space around the bike, so it fills the space it's shown in. */
export async function trimPhoto(input: Buffer): Promise<{ body: Buffer; type: string }> {
  const { default: sharp } = await import('sharp');
  const { data, info } = await sharp(input).rotate().resize({ width: MAX_WIDTH, withoutEnlargement: true }).trim({ threshold: 20 }).toBuffer({ resolveWithObject: true });
  return info.channels === 4
    ? { body: await sharp(data).png({ compressionLevel: 9 }).toBuffer(), type: 'image/png' }
    : { body: await sharp(data).jpeg({ quality: 86, mozjpeg: true }).toBuffer(), type: 'image/jpeg' };
}

/** Photo n of a bike as the shop shows it (badge included), without the empty space around it. */
export async function trimmedPhoto(bikeId: string, index: number): Promise<{ body: Buffer; type: string } | { redirect: string } | null> {
  const photo = await brandedPhoto(bikeId, index);
  if (!photo) return null;
  const key = `${bikeId}:${index}:trim:${shortHash('redirect' in photo ? photo.redirect : photo.body.toString('base64'))}`;
  const hit = cache.get(key);
  if (hit) return hit;
  try {
    const made = await trimPhoto('redirect' in photo ? await loadSource(photo.redirect) : photo.body);
    if (cache.size >= CACHE_SIZE) cache.delete(cache.keys().next().value!);
    cache.set(key, made);
    return made;
  } catch (error) {
    logger.warn({ error: (error as Error).message, bikeId, index }, 'Bike photo could not be trimmed; sending it as it is');
    return photo;
  }
}

/** The rider app's address for a bike's first photo; `v` changes with the photo or its badge. */
export async function riderPhotoPath(bike: { id: string; images: string[] }): Promise<string | null> {
  const [b] = await brandBikes([{ id: bike.id, images: bike.images.slice(0, 1) }]);
  return b?.images[0] ? `/api/bikes/${bike.id}/photo/0?trim=1&v=${shortHash(b.images[0])}` : null;
}

/** The app's welcome-screen photo: the chosen bike's first photo (stamped), or the newest bike's. */
export async function welcomePhotoPath(): Promise<string | null> {
  const s = await getBadgeSettings();
  const pick = s.welcomeBikeId
    ? await prisma.bike.findUnique({ where: { id: s.welcomeBikeId }, select: { id: true, images: true } })
    : null;
  const bike = pick?.images?.length ? pick : await prisma.bike.findFirst({ where: { images: { isEmpty: false } }, orderBy: { createdAt: 'desc' }, select: { id: true, images: true } });
  if (!bike) return null;
  const [branded] = await brandBikes([bike]);
  return branded.images[0] ?? null;
}
