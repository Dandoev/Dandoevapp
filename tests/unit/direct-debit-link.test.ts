import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ default: {} }));
vi.mock('@/lib/queue', () => ({ enqueueNotification: vi.fn() }));

import { directDebitLink, verifyDirectDebitLink } from '@/lib/direct-debit';

const parts = (link: string) => {
  const q = new URL(link).searchParams;
  return { u: q.get('u')!, t: q.get('t')! };
};

describe('the direct-debit link we text riders', () => {
  beforeEach(() => {
    vi.stubEnv('INVOICE_LINK_SECRET', 'test-secret');
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'https://example.test');
    vi.useFakeTimers();
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); });

  it('still works a long time after it was sent', () => {
    vi.setSystemTime(new Date('2026-01-01'));
    const { u, t } = parts(directDebitLink('rider-1'));
    vi.setSystemTime(new Date('2028-01-01'));
    expect(verifyDirectDebitLink(u, t)).toBe(true);
  });

  it('is refused for another rider, when changed, or when incomplete', () => {
    const { u, t } = parts(directDebitLink('rider-1'));
    expect(verifyDirectDebitLink('rider-2', t)).toBe(false);
    expect(verifyDirectDebitLink(u, `1${t}`)).toBe(false);
    expect(verifyDirectDebitLink(u, t.slice(0, -1))).toBe(false);
    expect(verifyDirectDebitLink(u, null)).toBe(false);
    expect(verifyDirectDebitLink(null, t)).toBe(false);
  });
});
