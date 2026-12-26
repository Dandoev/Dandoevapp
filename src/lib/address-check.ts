// ============================================================
// Application location vs stated address
// The customer's typed address is turned into coordinates (Google Geocoding API)
// and compared with where they were when they applied. A large gap is a fraud
// signal for staff to look at — never an automatic rejection (riders often apply
// from work or on the road).
//
// Key: GOOGLE_GEOCODING_API_KEY (server-side; restrict by IP or leave unrestricted
// but limited to the Geocoding API). Falls back to the Maps browser key.
// ============================================================
import prisma from './prisma';
import logger from './logger';
import { getSetting } from './integration-settings';

/** Server key first, then the browser key, under any common name it may have been given. */
const GEOCODING_KEY_NAMES = [
  'GOOGLE_GEOCODING_API_KEY', 'NEXT_PUBLIC_GOOGLE_MAPS_API_KEY', 'GOOGLE_MAPS_API_KEY', 'NEXT_PUBLIC_GOOGLE_MAPS_KEY', 'GOOGLE_MAPS_KEY', 'GOOGLE_API_KEY',
];
export async function geocodingKey(): Promise<string | undefined> {
  for (const n of GEOCODING_KEY_NAMES) {
    const v = await getSetting(n);
    if (v) return v;
  }
  return undefined;
}

export type AddressCheck = 'match' | 'same_area' | 'far' | 'not_found' | 'error';

interface GeocodeResult {
  latitude: number;
  longitude: number;
  precision: string; // ROOFTOP | RANGE_INTERPOLATED | GEOMETRIC_CENTER | APPROXIMATE
  formatted: string;
}

/** Distance between two points in kilometres (haversine). */
export function distanceKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/**
 * Classify the gap. Thresholds widen when the address could only be placed roughly
 * (e.g. only the town was found) and by the GPS accuracy of the phone.
 */
export function classifyDistance(km: number, precision: string, gpsAccuracyMeters?: number | null): Exclude<AddressCheck, 'not_found' | 'error'> {
  const slack = (gpsAccuracyMeters ?? 0) / 1000;
  const rough = precision === 'APPROXIMATE';
  const matchKm = (rough ? 10 : 2) + slack;
  const areaKm = (rough ? 40 : 25) + slack;
  if (km <= matchKm) return 'match';
  if (km <= areaKm) return 'same_area';
  return 'far';
}

/** Find coordinates for a Nigerian address. Returns null when Google can't place it. */
export async function geocodeAddress(address: string): Promise<GeocodeResult | null> {
  const key = await geocodingKey();
  if (!key) throw new Error('No Google API key configured for address checks');

  const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
  url.searchParams.set('address', address);
  url.searchParams.set('components', 'country:NG');
  url.searchParams.set('region', 'ng');
  url.searchParams.set('key', key);

  const res = await fetch(url, { signal: AbortSignal.timeout(8000) });
  const body = (await res.json().catch(() => ({}))) as {
    status?: string;
    error_message?: string;
    results?: { formatted_address: string; geometry: { location: { lat: number; lng: number }; location_type: string } }[];
  };

  if (body.status === 'ZERO_RESULTS') return null;
  if (body.status !== 'OK' || !body.results?.length) {
    throw new Error(`Geocoding failed: ${body.status ?? res.status}${body.error_message ? ` — ${body.error_message}` : ''}`);
  }

  const top = body.results[0];
  return {
    latitude: top.geometry.location.lat,
    longitude: top.geometry.location.lng,
    precision: top.geometry.location_type,
    formatted: top.formatted_address,
  };
}

/**
 * Compare a loan-application checkpoint with the customer's stated address and save the result.
 * Never throws — a failed check is recorded as 'error' and can be re-run by staff.
 */
export async function checkApplicationAddress(checkpointId: string): Promise<AddressCheck> {
  const cp = await prisma.locationCheckpoint.findUnique({
    where: { id: checkpointId },
    include: { user: { select: { address: true, city: true, state: true } } },
  });
  if (!cp) return 'error';

  const parts = [cp.user.address, cp.user.city, cp.user.state].map((p) => p?.trim()).filter(Boolean);
  const statedAddress = parts.length ? `${parts.join(', ')}, Nigeria` : null;

  const save = (data: Record<string, unknown>) =>
    prisma.locationCheckpoint.update({ where: { id: checkpointId }, data: { statedAddress, addressCheckedAt: new Date(), ...data } });

  if (!statedAddress) {
    await save({ addressCheck: 'not_found' });
    return 'not_found';
  }

  try {
    const geo = await geocodeAddress(statedAddress);
    if (!geo) {
      await save({ addressCheck: 'not_found', statedLatitude: null, statedLongitude: null, distanceFromStatedKm: null });
      return 'not_found';
    }
    const km = distanceKm({ lat: cp.latitude, lng: cp.longitude }, { lat: geo.latitude, lng: geo.longitude });
    const result = classifyDistance(km, geo.precision, cp.accuracyMeters);
    await save({
      statedLatitude: geo.latitude,
      statedLongitude: geo.longitude,
      statedPrecision: geo.precision,
      distanceFromStatedKm: Math.round(km * 10) / 10,
      addressCheck: result,
    });
    if (result === 'far') logger.warn({ checkpointId, km: Math.round(km) }, 'Application location far from stated address');
    return result;
  } catch (error: any) {
    logger.error({ checkpointId, error: error.message }, 'Address check failed');
    await save({ addressCheck: 'error' }).catch(() => null);
    return 'error';
  }
}
