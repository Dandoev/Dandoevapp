// Service centres: when they are open, Lagos time, and how their days read. No database.
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ default: {} }));

import { centreOpen, daysLabel } from '@/lib/ops/repairs';

describe('Service centres', () => {
  const c = { openDays: [1, 2, 3, 4, 5, 6], openFrom: '08:00', openTo: '18:00' };
  it('opens and closes on Lagos time (UTC+1), and not on its closed day', () => {
    expect(centreOpen(c, new Date('2026-12-28T06:59:00Z'))).toBe(false); // Monday 07:59
    expect(centreOpen(c, new Date('2026-12-28T07:00:00Z'))).toBe(true);
    expect(centreOpen(c, new Date('2026-12-28T17:00:00Z'))).toBe(false); // 18:00
    expect(centreOpen(c, new Date('2026-12-27T10:00:00Z'))).toBe(false); // Sunday
  });
  it('writes the days the short way', () => {
    expect(daysLabel([0, 1, 2, 3, 4, 5, 6])).toBe('Every day');
    expect(daysLabel([6, 5, 4, 3, 2, 1])).toBe('Mon–Sat');
    expect(daysLabel([5, 1, 3])).toBe('Mon, Wed, Fri');
    expect(daysLabel([0, 6])).toBe('Sat, Sun');
  });
});
