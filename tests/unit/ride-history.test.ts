import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/prisma', () => ({ default: {} }));
import { batteryLabel, bikeSpecs } from '@/lib/bike-specs';
import { areaName, cellCentre, cellOf } from '@/lib/ops/places';
import { areasAlong, batteryTotals, chargeSpent, lagosMonth, placesVisited, tripView, whOf } from '@/lib/ops/trips';

describe('bike specs', () => {
  const x4 = { description: 'Rugged 29-inch utility e-bike with 500W motor, single 48V 10Ah battery, basic dashboard.', batteryCapacity: 15,
    features: ['Basic dashboard', 'Anti-theft motion alerts', '29 inch All-Terrain Tyre', 'Front & Rear Disc Brakes', 'Single 48V 10Ah Battery'] };
  it('reads what staff already typed while the boxes are empty', () => {
    const s = bikeSpecs(x4);
    expect(s).toMatchObject({ batteryVolts: 48, batteryAh: 10, batteryWh: 480, tyres: '29 inch All-Terrain Tyre', brakes: 'Front & Rear Disc Brakes', dashboard: 'Basic dashboard', extras: ['Anti-theft motion alerts'] });
    expect(batteryLabel(s)).toBe('48V 10Ah');
  });
  it('the boxes win once filled in', () => {
    expect(bikeSpecs({ ...x4, batteryVolts: 48, tyres: '29 x 2.1 tubeless', maxLoadKg: 120 })).toMatchObject({ batteryAh: 15, batteryWh: 720, tyres: '29 x 2.1 tubeless', maxLoadKg: 120, extras: ['Anti-theft motion alerts'] });
  });
  it('load, pedal range, watt-hours and nothing at all', () => {
    expect(bikeSpecs({ features: ['PAS Range: 115KM', 'Max load: 150KG', 'Swappable 48V 20Ah Battery', 'Single 48V 20Ah Battery'] })).toMatchObject({ maxLoadKg: 150, pedalRangeKm: 115, batteryWh: 960, extras: [] });
    expect(bikeSpecs({ batteryCapacity: 2400 })).toMatchObject({ batteryAh: null, batteryWh: 2400 });
    expect(batteryLabel(bikeSpecs({}))).toBeNull();
  });
});

describe('battery used', () => {
  it('counts across a swap and ignores a wobble', () => {
    expect(chargeSpent([80, 78, 79, 70])).toBe(10);
    expect(chargeSpent([30, 20, 98, 90])).toBe(18);
    expect(chargeSpent([null, 50])).toBeNull();
    expect(whOf(10, 480)).toBe(48);
    expect(whOf(null, 480)).toBeNull();
  });
  it('totals leave out rides with no reading', () => {
    const t = (km: number, chargeUsed: number | null) => ({ km, minutes: 10, chargeUsed, startCharge: null, endCharge: null });
    expect(batteryTotals([t(8, 10), t(5, null)], 480)).toEqual({ chargeUsed: 10, wh: 48, whPerKm: 6 });
    expect(batteryTotals([t(5, null)], 480)).toEqual({ chargeUsed: null, wh: null, whPerKm: null });
  });
});

describe('areas', () => {
  const at = (min: number) => new Date(Date.UTC(2026, 11, 20, 8, min));
  const p = (lat: number, min: number, charge: number) => ({ lat, lng: 3.3712, at: at(min), charge });
  const route = [p(6.501, 0, 80), p(6.503, 2, 79), p(6.511, 6, 77), p(6.513, 8, 76), p(6.531, 14, 72), p(6.533, 15, 71)];
  const names = new Map<string, string | null>([[cellOf(route[0]), 'Yaba'], [cellOf(route[2]), 'Shomolu'], [cellOf(route[4]), 'Maryland']]);
  it('says when each area was reached and what it took', () => {
    const a = areasAlong(route, names);
    expect(a.map((x) => [x.area, x.minutes, x.chargeUsed])).toEqual([['Yaba', 6, 3], ['Shomolu', 8, 5], ['Maryland', 1, 1]]);
    expect(a[1].at).toBe('2026-12-20T08:06:00.000Z');
    expect(areasAlong(route, new Map())).toEqual([]);
    expect(areasAlong([], names)).toEqual([]);
  });
  it('sends Google the middle of the square, not the spot', () => {
    expect(cellCentre(cellOf({ lat: 6.50123, lng: 3.37456 }))).toEqual({ lat: 6.5025, lng: 3.3725 });
  });
  it('prefers the neighbourhood', () => {
    expect(areaName([{ address_components: [{ long_name: 'Lagos', types: ['locality'] }] }, { address_components: [{ long_name: 'Yaba', types: ['neighborhood'] }] }])).toBe('Yaba');
    expect(areaName([])).toBeNull();
  });
  it('counts a place once per ride', () => {
    expect(placesVisited([{ startedAt: at(0), areas: ['Yaba', 'Ikeja', 'Yaba'] }, { startedAt: at(9), areas: ['Yaba'] }]).map((x) => [x.name, x.visits])).toEqual([['Yaba', 2], ['Ikeja', 1]]);
  });
  it('never shows a rider coordinates', () => {
    expect(tripView({ id: 'a', startedAt: at(0), endedAt: at(9), km: 4, minutes: 9, fromLabel: '6.501, 3.371', toLabel: 'Yaba', maxKmh: null, startCharge: 50, endCharge: 40, chargeUsed: null }, 480)).toMatchObject({ from: 'Start', to: 'Yaba', chargeUsed: 10, wh: 48 });
  });
  it('months run on Lagos time', () => {
    expect(lagosMonth('2026-12')).toEqual({ from: new Date('2026-11-30T23:00:00Z'), to: new Date('2026-12-31T23:00:00Z') });
    expect(lagosMonth('2026-13')).toBeNull();
  });
});
