import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ default: {} }));

import { checkLimits, levelLimits, levelNeeded } from '@/lib/kyc-limits';

const limits = levelLimits({
  level1MaxLoan: 1_500_000, level1MaxBikes: 1,
  level2MaxLoan: 3_000_000, level2MaxBikes: 2,
  level3MaxLoan: 5_000_000, level3MaxBikes: 5,
});
const none = { bikes: 0, amount: 0 };

describe('what each verification level allows', () => {
  it('a small first plan needs only Level 1', () => {
    expect(levelNeeded(limits, none, 1_200_000)).toBe(1);
    expect(checkLimits(1, limits, none, 1_200_000)).toEqual({ ok: true });
  });

  it('a bigger plan needs a higher level, and says which', () => {
    expect(levelNeeded(limits, none, 2_000_000)).toBe(2);
    const r = checkLimits(1, limits, none, 2_000_000);
    expect(r).toMatchObject({ ok: false, needLevel: 2 });
    if (!r.ok) expect(r.message).toMatch(/needs Level 2.*You're on Level 1/);
  });

  it('a second bike needs Level 2 even when it is cheap', () => {
    expect(levelNeeded(limits, { bikes: 1, amount: 800_000 }, 800_000)).toBe(2);
  });

  it('what is already borrowed counts towards the limit', () => {
    expect(levelNeeded(limits, { bikes: 1, amount: 2_500_000 }, 1_000_000)).toBe(3);
  });

  it('nothing verified: told to verify', () => {
    const r = checkLimits(0, limits, none, 500_000);
    expect(r).toMatchObject({ ok: false, needLevel: 1 });
    if (!r.ok) expect(r.message).toMatch(/Verify your account/);
  });

  it('more than any level allows: no level to point to', () => {
    expect(checkLimits(3, limits, none, 6_000_000)).toMatchObject({ ok: false, needLevel: null });
    const full = checkLimits(3, limits, { bikes: 5, amount: 1_000_000 }, 100_000);
    expect(full).toMatchObject({ ok: false, needLevel: null });
    if (!full.ok) expect(full.message).toMatch(/already have 5 bikes/);
  });
});
