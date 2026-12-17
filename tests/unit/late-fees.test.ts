import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ default: {} }));
vi.mock('@/lib/queue', () => ({ enqueueNotification: async () => 'job' }));
vi.mock('@/lib/loan-settings', () => ({ getLoanTerms: async () => ({}), getLateFeeDaily: async () => ({ percent: 1, since: null }) }));

import { graceEndsAt, lateFeeAt } from '@/lib/overdue-service';

describe('late payments: 1 grace day, then 2% and +1% a day', () => {
  const due = new Date('2026-12-21T00:00:00Z'); // Monday
  const ends = graceEndsAt(due, 1);
  const at = (iso: string) => new Date(iso);

  it('Tuesday is the grace day: no fee', () => {
    expect(lateFeeAt(10_000, 2, 1, ends, at('2026-12-22T08:00:00Z'))).toBe(0);
  });
  it("Wednesday's run adds 2%", () => {
    expect(lateFeeAt(10_000, 2, 1, ends, at('2026-12-23T08:00:00Z'))).toBe(200);
  });
  it('each further day adds 1%', () => {
    expect(lateFeeAt(10_000, 2, 1, ends, at('2026-12-24T08:00:00Z'))).toBe(300);
    expect(lateFeeAt(10_000, 2, 1, ends, at('2026-12-25T08:00:00Z'))).toBe(400);
  });
  it('a second run on the same day gives the same fee', () => {
    expect(lateFeeAt(10_000, 2, 1, ends, at('2026-12-23T08:00:00Z'))).toBe(lateFeeAt(10_000, 2, 1, ends, at('2026-12-23T20:00:00Z')));
  });
  it('no daily extra when it is 0 (older plans)', () => {
    expect(lateFeeAt(10_000, 2, 0, ends, at('2026-12-26T08:00:00Z'))).toBe(200);
  });
});
