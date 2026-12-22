// ============================================================
// Geofences (BRD GPS-03). Each valid GPS fix is checked against active zones.
// Entering / leaving only counts after two fixes in a row agree (GPS drift), poor fixes
// (HDOP > 5) are ignored, and repeat alerts are suppressed for 30 minutes per bike and zone.
// A geofence never locks a bike or cuts power: it logs and alerts staff only.
// ============================================================
import prisma from '../prisma';
import { distanceM, openIncident } from './common';

type ZoneState = Record<string, { inside: boolean; pending?: boolean; alertedAt?: number }>;

export async function checkGeofences(deviceId: string, bikeUnitId: string | null, lat: number | null, lng: number | null, hdop: number | null, prevZones: unknown) {
  if (!bikeUnitId || lat == null || lng == null) return;
  if (hdop != null && hdop > 5) return;
  const zones = await prisma.opsGeofence.findMany({ where: { active: true } });
  if (!zones.length) return;
  const state: ZoneState = { ...((prevZones as ZoneState) ?? {}) };
  const unit = await prisma.bikeUnit.findUnique({ where: { id: bikeUnitId }, select: { chassisNumber: true } });

  for (const z of zones) {
    const ids = Array.isArray(z.bikeUnitIds) ? (z.bikeUnitIds as string[]) : null;
    if (ids && !ids.includes(bikeUnitId)) continue;
    const inside = distanceM(lat, lng, z.lat, z.lng) <= z.radiusM;
    const s = state[z.id];
    if (!s) { state[z.id] = { inside }; continue; } // first sighting sets the baseline, no event
    if (s.inside === inside) { s.pending = false; continue; }
    if (!s.pending) { s.pending = true; continue; } // wait for a second fix to agree
    s.inside = inside; s.pending = false;
    await prisma.opsGeofenceEvent.create({ data: { geofenceId: z.id, bikeUnitId, kind: inside ? 'enter' : 'exit', lat, lng } });
    const alarming = (z.kind === 'keep_in' && !inside) || (z.kind === 'keep_out' && inside);
    if (alarming && (!s.alertedAt || Date.now() - s.alertedAt > 30 * 60_000)) {
      s.alertedAt = Date.now();
      await openIncident({
        severity: 'medium', kind: 'geofence',
        title: `${unit?.chassisNumber ?? 'Bike'} ${inside ? 'entered' : 'left'} ${z.name}`,
        details: `At ${lat.toFixed(5)}, ${lng.toFixed(5)}. The bike was not locked.`,
        assetType: 'bike', assetId: bikeUnitId,
      });
    }
  }
  await prisma.opsDevice.update({ where: { id: deviceId }, data: { zones: state as object } });
}
