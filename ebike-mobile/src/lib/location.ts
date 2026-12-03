import * as Location from 'expo-location';

export type CapturedLocation = { latitude: number; longitude: number; accuracy?: number };

/**
 * Asks for permission (if needed) and reads the current position once.
 * Returns null when the customer declines or the position can't be read,
 * so nothing is ever blocked on location.
 */
export async function captureLocationOnce(): Promise<CapturedLocation | null> {
  try {
    const { status } = await Location.requestForegroundPermissionsAsync();
    if (status !== 'granted') return null;
    const pos = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }),
      new Promise<null>(r => setTimeout(() => r(null), 10_000)),
    ]);
    if (!pos) return null;
    return {
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      accuracy: pos.coords.accuracy ?? undefined,
    };
  } catch {
    return null;
  }
}

/** "Victoria Island, Lagos" for a position, or null. */
export async function placeName(loc: CapturedLocation): Promise<string | null> {
  try {
    const [p] = await Location.reverseGeocodeAsync({ latitude: loc.latitude, longitude: loc.longitude });
    return p ? [p.district || p.subregion || p.street, p.city || p.region].filter(Boolean).join(', ') || null : null;
  } catch {
    return null;
  }
}
