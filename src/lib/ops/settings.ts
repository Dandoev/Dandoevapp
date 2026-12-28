// ============================================================
// Operations settings (Admin → Operations → Settings): swap prices, battery
// safety limits, bike defaults, road-alert rules. Stored as JSON rows in
// ops_settings; anything not saved yet uses the defaults below.
// ============================================================
import prisma from '../prisma';

export interface PriceBand { minPercent: number; maxPercent: number; price: number | null }

export interface OpsSettings {
  pricing: { bands: PriceBand[] };
  battery: {
    readyMinSoc: number; readyMaxTempC: number; readyMinSoh: number;
    quarantineTempC: number; quarantineSpreadMv: number; quarantineOnFlags: boolean; riderLowChargeWarn: number;
  };
  bike: {
    /** Lock parked bikes by themselves, for riders who haven't chosen for themselves in the app. */
    standbyAutoLock: boolean; autoLockMin: number;
    /** The bike switching itself off when idle. "default": leave each bike as it was made. */
    autoPowerOff: 'default' | 'on' | 'off';
    speedLimits: { low: number; medium: number; high: number };
    heartbeatSec: number; statusWhileRidingSec: number; trackingSec: number;
    sensitivity: 1 | 2 | 3; lockButtonEnabled: boolean;
  };
  lock: { stoppedForSec: number; expiresAfterMin: number };
  road: { rules: Record<string, { radiusM: number; hours: number }>; reportsPerHour: number };
  /** cardTap: the cabinets have a card reader, so the app tells riders they can tap their card. */
  swap: { stepTimeoutSec: number; cardTap: boolean };
  /** A service is due every so many km or days, whichever is first. Riders are only reminded if `remind` is on. */
  service: { intervalKm: number; intervalDays: number; remindBeforeKm: number; remind: boolean; place: string };
}

export const DEFAULT_OPS_SETTINGS: OpsSettings = {
  pricing: {
    bands: [
      { minPercent: 0, maxPercent: 19, price: 2000 },
      { minPercent: 20, maxPercent: 29, price: null },
      { minPercent: 30, maxPercent: 49, price: null },
      { minPercent: 50, maxPercent: 69, price: null },
      { minPercent: 70, maxPercent: 100, price: null },
    ],
  },
  battery: { readyMinSoc: 95, readyMaxTempC: 45, readyMinSoh: 75, quarantineTempC: 55, quarantineSpreadMv: 150, quarantineOnFlags: true, riderLowChargeWarn: 20 },
  bike: {
    standbyAutoLock: false, autoLockMin: 10, autoPowerOff: 'default', speedLimits: { low: 15, medium: 20, high: 25 },
    heartbeatSec: 240, statusWhileRidingSec: 10, trackingSec: 10, sensitivity: 2, lockButtonEnabled: true,
  },
  lock: { stoppedForSec: 60, expiresAfterMin: 30 },
  road: {
    rules: {
      crash: { radiusM: 1000, hours: 2 },
      obstruction: { radiusM: 500, hours: 2 },
      road_closed: { radiusM: 1500, hours: 12 },
      flooding: { radiusM: 1500, hours: 3 },
      other: { radiusM: 500, hours: 1 },
    },
    reportsPerHour: 5,
  },
  swap: { stepTimeoutSec: 180, cardTap: false },
  service: { intervalKm: 1000, intervalDays: 90, remindBeforeKm: 100, remind: false, place: '' },
};

export type OpsSettingKey = keyof OpsSettings;

export async function getOpsSettings(): Promise<OpsSettings> {
  const rows = await prisma.opsSetting.findMany();
  const out = structuredClone(DEFAULT_OPS_SETTINGS) as unknown as Record<string, unknown>;
  for (const r of rows) {
    if (r.key in out && r.value && typeof r.value === 'object') out[r.key] = { ...(out[r.key] as object), ...(r.value as object) };
  }
  return out as unknown as OpsSettings;
}

export async function saveOpsSetting<K extends OpsSettingKey>(key: K, value: OpsSettings[K], adminId: string) {
  await prisma.opsSetting.upsert({
    where: { key },
    create: { key, value: value as object, updatedBy: adminId },
    update: { value: value as object, updatedBy: adminId },
  });
  await prisma.auditLog.create({
    data: { userId: adminId, action: `ops_settings_${key}`, resource: 'ops_settings', resourceId: key, details: JSON.stringify(value).slice(0, 900) },
  });
}

/** The price for a battery returned at [percent], or null if DandoEv hasn't set that band. */
export function priceFor(percent: number | null | undefined, bands: PriceBand[]): number | null {
  if (percent == null) return null;
  const b = bands.find((x) => percent >= x.minPercent && percent <= x.maxPercent);
  return b?.price ?? null;
}
