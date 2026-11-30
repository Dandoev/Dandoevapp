import { beforeEach, describe, expect, it, vi } from 'vitest';

const { findMany } = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock('../prisma', () => ({ default: { systemConfig: { findMany } } }));

import { DEFAULT_SYSTEM_PARAMETERS, getSystemParameters, systemParametersSchema } from '../system-parameters';

describe('system parameters', () => {
  beforeEach(() => findMany.mockReset());

  it('uses current policy defaults when no values have been saved', async () => {
    findMany.mockResolvedValue([]);
    await expect(getSystemParameters()).resolves.toEqual(DEFAULT_SYSTEM_PARAMETERS);
  });

  it('loads persisted values and keeps the rest at their defaults', async () => {
    findMany.mockResolvedValue([{ key: 'monthlyInterestPercent', value: '3.5' }, { key: 'maxTenureMonths', value: '12' }]);
    await expect(getSystemParameters()).resolves.toMatchObject({ monthlyInterestPercent: 3.5, maxTenureMonths: 12, lateFeePercent: 2 });
  });

  it('rejects invalid or unknown controls instead of persisting inert settings', () => {
    expect(systemParametersSchema.safeParse({ ...DEFAULT_SYSTEM_PARAMETERS, maxTenureMonths: 24 }).success).toBe(false);
    expect(systemParametersSchema.safeParse({ ...DEFAULT_SYSTEM_PARAMETERS, monoEnvironment: 'sandbox' }).success).toBe(false);
  });
});
