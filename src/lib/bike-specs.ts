// ============================================================
// A bike's full specification, as every screen shows it (website, main app, rider app, receipts).
// Staff fill in the separate boxes in Admin → Bikes. Until they do, the values are read from the
// features and description they already typed ("Single 48V 10Ah Battery").
// ============================================================

export type BikeSpecSource = {
  description?: string | null; features?: string[] | null; batteryCapacity?: number | null; batteryVolts?: number | null;
  tyres?: string | null; brakes?: string | null; dashboard?: string | null; maxLoadKg?: number | null;
};

export type BikeSpecs = {
  batteryVolts: number | null; batteryAh: number | null; batteryWh: number | null;
  tyres: string | null; brakes: string | null; dashboard: string | null; maxLoadKg: number | null;
  /** Range with pedalling, when staff wrote one. */
  pedalRangeKm: number | null;
  /** The features not already shown as one of the values above. */
  extras: string[];
};

/** Above this, the battery figure can only be watt-hours: no e-bike pack holds 200 Ah. */
const MAX_AH = 200;
const PACK = /(\d+(?:\.\d+)?)\s*V\s*[,/x×-]?\s*(\d+(?:\.\d+)?)\s*Ah\b/i;
const text = (v?: string | null) => v?.trim() || null;

export function bikeSpecs(b: BikeSpecSource): BikeSpecs {
  const features = (b.features ?? []).map((f) => f.trim()).filter(Boolean);
  const used = new Set<string>();
  const find = (re: RegExp, not?: RegExp) => {
    const f = features.find((x) => re.test(x) && !not?.test(x));
    if (f) used.add(f);
    return f ?? null;
  };

  const packs = features.filter((f) => PACK.test(f));
  packs.forEach((f) => used.add(f));
  const written = PACK.exec([...packs, b.description ?? ''].join(' '));

  const stored = b.batteryCapacity || null;
  let volts = b.batteryVolts || null, ah: number | null = null, wh: number | null = null;
  if (!volts && written) {
    // The box for the voltage is still empty: the written pack is one consistent figure.
    volts = Number(written[1]);
    ah = Number(written[2]);
  } else if (stored) {
    if (stored > MAX_AH) wh = stored;
    else ah = stored;
  } else if (written) ah = Number(written[2]);
  if (wh != null && volts) ah = Math.round((wh / volts) * 10) / 10;
  else if (wh == null && ah != null && volts) wh = Math.round(volts * ah);

  // Always looked for, so a feature repeated in its own box isn't listed twice.
  const tyre = find(/\bty(re|er)s?\b|\btires?\b/i), brake = find(/\bbrakes?\b/i), dash = find(/\bdashboard\b/i, /phone mount/i);
  const load = find(/max(imum)?\.?\s*load/i), pedal = find(/\bPAS\b.*range|pedal.*range/i);
  const firstNumber = (s: string | null) => { const n = /\d+(?:\.\d+)?/.exec(s ?? ''); return n ? Math.round(Number(n[0])) : null; };
  return {
    batteryVolts: volts, batteryAh: ah, batteryWh: wh,
    tyres: text(b.tyres) ?? tyre, brakes: text(b.brakes) ?? brake, dashboard: text(b.dashboard) ?? dash,
    maxLoadKg: b.maxLoadKg || firstNumber(load), pedalRangeKm: firstNumber(pedal),
    extras: features.filter((f) => !used.has(f)),
  };
}

/** "48V 10Ah", "480 Wh" or null. */
export function batteryLabel(s: Pick<BikeSpecs, 'batteryVolts' | 'batteryAh' | 'batteryWh'>): string | null {
  if (s.batteryVolts && s.batteryAh) return `${s.batteryVolts}V ${s.batteryAh}Ah`;
  return s.batteryWh ? `${s.batteryWh} Wh` : s.batteryAh ? `${s.batteryAh} Ah` : null;
}

/** The bike with its specs on it, for the API. */
export const withSpecs = <T extends BikeSpecSource>(b: T): T & { specs: BikeSpecs } => ({ ...b, specs: bikeSpecs(b) });
