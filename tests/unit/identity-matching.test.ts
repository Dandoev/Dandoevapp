import { describe, it, expect } from 'vitest';
import { namesMatch, normalizeDob, isWatchListed } from '@/lib/bvn-matching';

describe('BVN / NIMC name matching', () => {
  it('matches the same name', () => {
    expect(namesMatch({ firstName: 'Chinedu', lastName: 'Okafor' }, { first_name: 'CHINEDU', last_name: 'OKAFOR' })).toBe(true);
  });
  it('matches when first and last names are swapped', () => {
    expect(namesMatch({ firstName: 'Okafor', lastName: 'Chinedu' }, { first_name: 'Chinedu', last_name: 'Okafor' })).toBe(true);
  });
  it('matches a customer who uses their middle name', () => {
    expect(namesMatch({ firstName: 'Emeka', lastName: 'Okafor' }, { first_name: 'Chinedu', middle_name: 'Emeka', last_name: 'Okafor' })).toBe(true);
  });
  it('ignores accents and punctuation', () => {
    expect(namesMatch({ firstName: 'Adébáyọ̀', lastName: "O'Neil" }, { first_name: 'ADEBAYO', last_name: 'O NEIL' })).toBe(true);
  });
  it('rejects a different surname', () => {
    expect(namesMatch({ firstName: 'Chinedu', lastName: 'Adeyemi' }, { first_name: 'Chinedu', last_name: 'Okafor' })).toBe(false);
  });
  it('rejects when the record has no name', () => {
    expect(namesMatch({ firstName: 'A', lastName: 'B' }, {})).toBe(false);
  });
});

describe('date of birth normalisation', () => {
  it.each([
    ['1990-01-05', '1990-01-05'],
    ['1990-1-5', '1990-01-05'],
    ['1990-01-05T00:00:00.000Z', '1990-01-05'],
    ['05/01/1990', '1990-01-05'], // Nigerian day-first format
    ['05-Jan-1990', '1990-01-05'],
    ['5 January 1990', '1990-01-05'],
  ])('%s → %s', (input, expected) => {
    expect(normalizeDob(input)).toBe(expected);
  });
  it('returns null for unknown formats', () => {
    expect(normalizeDob('yesterday')).toBeNull();
    expect(normalizeDob(undefined)).toBeNull();
  });
});

describe('watch-list flag', () => {
  it.each([[true, true], ['YES', true], ['yes', true], ['NO', false], [false, false], [undefined, false], ['', false]])(
    '%s → %s',
    (value, expected) => expect(isWatchListed(value as never)).toBe(expected)
  );
});
