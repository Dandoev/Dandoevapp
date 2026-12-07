import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';

let lastWhere: Record<string, unknown> | null = null;
let otherExists = false;
vi.mock('@/lib/prisma', () => ({
  default: { user: { findFirst: async ({ where }: { where: Record<string, unknown> }) => { lastWhere = where; return otherExists ? { id: 'other' } : null; } } },
}));

import { identityHash, identityTakenByOther, assertIdentityFree, IdentityInUseError } from '@/lib/identity-uniqueness';

beforeAll(() => { process.env.FIELD_ENCRYPTION_KEY = 'test-key-for-fingerprints'; });
beforeEach(() => { otherExists = false; lastWhere = null; });

describe('one BVN / NIN per account', () => {
  it('fingerprints the number, ignoring spaces and dashes', () => {
    expect(identityHash('bvn', '22123456789')).toBe(identityHash('bvn', '221-2345 6789'));
    expect(identityHash('bvn', '22123456789')).not.toContain('22123456789');
    expect(identityHash('bvn', '22123456789')).not.toBe(identityHash('nin', '22123456789'));
  });

  it('is blocked when another live account holds the number, and deleted accounts do not count', async () => {
    otherExists = true;
    expect(await identityTakenByOther('me', 'nin', '12345678901')).toBe(true);
    expect(lastWhere).toMatchObject({ id: { not: 'me' }, NOT: { email: { endsWith: '@deleted.invalid' } }, ninHash: identityHash('nin', '12345678901') });
    await expect(assertIdentityFree('me', 'nin', '12345678901')).rejects.toBeInstanceOf(IdentityInUseError);
  });

  it('is free when no other account has it', async () => {
    expect(await identityTakenByOther('me', 'bvn', '22123456789')).toBe(false);
    await expect(assertIdentityFree('me', 'bvn', '22123456789')).resolves.toBeUndefined();
  });
});
