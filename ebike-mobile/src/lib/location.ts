import * as Location from 'expo-location';

export type CapturedLocation = { latitude: number; longitude: number; accuracy?: number };

/** Why there is no location: refused, refused for good (only Settings can change it), phone location off, or not found. */
export type LocationProblem = 'denied' | 'blocked' | 'off' | 'failed';

const toCaptured = (pos: Location.LocationObject): CapturedLocation => ({
  latitude: pos.coords.latitude,
  longitude: pos.coords.longitude,
  accuracy: pos.coords.accuracy ?? undefined,
});

/** Asks for permission (if needed) and reads the current position once, or says what went wrong. */
export async function captureLocation(timeoutMs = 10_000): Promise<{ location: CapturedLocation } | { problem: LocationProblem }> {
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') return { problem: perm.canAskAgain ? 'denied' : 'blocked' };
    if (!(await Location.hasServicesEnabledAsync())) return { problem: 'off' };
    const pos = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null),
      new Promise<null>(r => setTimeout(() => r(null), timeoutMs)),
    ]);
    // Weak signal (indoors): a position the phone found in the last 10 minutes will do.
    const found = pos ?? (await Location.getLastKnownPositionAsync({ maxAge: 10 * 60_000 }));
    return found ? { location: toCaptured(found) } : { problem: 'failed' };
  } catch {
    return { problem: 'failed' };
  }
}

/** For places where location is optional (delivery, pickup): null when there is none, so nothing is blocked. */
export async function captureLocationOnce(): Promise<CapturedLocation | null> {
  const r = await captureLocation();
  return 'location' in r ? r.location : null;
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
