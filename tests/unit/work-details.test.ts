import { describe, it, expect } from 'vitest';
import { cleanWorkAreas, currentCompany, HAUL_RIDER, isWorkType, MAX_WORK_AREAS, WORK_AREAS } from '@/lib/work-details';

describe('cleanWorkAreas', () => {
  it('uses one spelling for listed areas and drops repeats', () => {
    expect(cleanWorkAreas([' ikeja', 'IKEJA', 'ibeju lekki', 'mile2']).areas).toEqual(['Ikeja', 'Ibeju-Lekki', 'Mile 2']);
  });
  it('keeps an area that is not listed, tidied', () => {
    expect(cleanWorkAreas(['gbagada  phase 2', 'Wuse, Abuja']).areas).toEqual(['Gbagada Phase 2', 'Wuse, Abuja']);
  });
  it('"Haul rider" (no particular area) replaces the rest', () => {
    expect(cleanWorkAreas(['Lekki', 'haul rider']).areas).toEqual([HAUL_RIDER]);
  });
  it('refuses nothing, too many, or odd input', () => {
    for (const bad of [undefined, 'Ikeja', [], ['  '], [5], ['<b>x</b>'], ['1234'], ['x'.repeat(41)], WORK_AREAS.slice(0, MAX_WORK_AREAS + 1)]) {
      expect(cleanWorkAreas(bad).error).toBeTruthy();
    }
    expect(cleanWorkAreas(WORK_AREAS.slice(0, MAX_WORK_AREAS)).areas).toHaveLength(MAX_WORK_AREAS);
  });
});

describe('currentCompany', () => {
  const now = new Date('2026-12-29T00:00:00Z');
  const row = (name: string, status: string, expiresAt: string | null = null) => ({ status, expiresAt: expiresAt ? new Date(expiresAt) : null, platform: { name } });
  it('is the newest one verified or being reviewed', () => {
    expect(currentCompany([row('Bolt', 'pending'), row('Glovo', 'verified')], now)).toEqual({ name: 'Bolt', status: 'pending' });
    expect(currentCompany([row('Bolt', 'rejected'), row('Glovo', 'verified', '2027-06-01')], now)?.name).toBe('Glovo');
  });
  it('falls back to the newest sent, or nothing', () => {
    expect(currentCompany([row('Bolt', 'rejected'), row('Glovo', 'verified', '2026-01-01')], now)?.name).toBe('Bolt');
    expect(currentCompany([], now)).toBeNull();
  });
});

it('only accepts the listed kinds of work', () => {
  expect(isWorkType('Logistics rider')).toBe(true);
  expect(isWorkType('Retired')).toBe(false);
  expect(isWorkType(null)).toBe(false);
});
