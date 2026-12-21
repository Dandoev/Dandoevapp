import { describe, expect, it } from 'vitest';
import { isNewerVersion } from '../../ebike-mobile/src/lib/version';

describe('isNewerVersion (App Store version against the installed one)', () => {
  it.each([
    ['1.1.3', '1.1.2', true],
    ['1.10.0', '1.9.9', true],
    ['2.0', '1.9.9', true],
    ['1.1.2', '1.1.2', false],
    ['1.1', '1.1.0', false],
    ['1.1.1', '1.1.2', false], // a TestFlight build ahead of the store
  ])('%s vs %s → %s', (store, mine, newer) => expect(isNewerVersion(store, mine)).toBe(newer));
});
