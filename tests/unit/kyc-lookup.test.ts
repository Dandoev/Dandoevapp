import { describe, expect, it } from 'vitest';
import { lookupNameMatches, lookupFullName, parseRecordDate, type BytidLookupResult } from '@/lib/bytid';
import { isPlaceholderEmail, maskEmail, placeholderEmail, signupTarget } from '@/lib/signup-verification';

const rec = (data: BytidLookupResult['data'], field_matches: BytidLookupResult['field_matches'] = null, status: BytidLookupResult['status'] = 'verified'): BytidLookupResult =>
  ({ id: 'x', status, data, field_matches });

describe('lookupNameMatches', () => {
  it("trusts Bytid's own first and last name match", () => {
    expect(lookupNameMatches(rec({}, { first_name: true, last_name: true }), 'Ada', 'Okafor')).toBe(true);
  });
  it('accepts names in a different order on the record', () => {
    expect(lookupNameMatches(rec({ full_name: 'OKAFOR ADAEZE CHIOMA' }), 'Adaeze', 'Okafor')).toBe(true);
  });
  it('rejects someone else', () => {
    expect(lookupNameMatches(rec({ full_name: 'JOHN ADEBAYO' }), 'Adaeze', 'Okafor')).toBe(false);
  });
  it('needs both names, not just a shared surname', () => {
    expect(lookupNameMatches(rec({ full_name: 'EMEKA OKAFOR' }), 'Adaeze', 'Okafor')).toBe(false);
  });
  it('never matches a record that was not found', () => {
    expect(lookupNameMatches(rec({ full_name: 'ADAEZE OKAFOR' }, null, 'not_found'), 'Adaeze', 'Okafor')).toBe(false);
  });
  it('builds the full name from parts', () => {
    expect(lookupFullName(rec({ first_name: 'ADAEZE', middle_name: 'TEST', last_name: 'OKAFOR' }))).toBe('ADAEZE TEST OKAFOR');
  });
});

describe('parseRecordDate', () => {
  it('reads "15-Jan-1990"', () => expect(parseRecordDate('15-Jan-1990')?.toISOString().slice(0, 10)).toBe('1990-01-15'));
  it('reads ISO dates', () => expect(parseRecordDate('1990-01-15')?.toISOString().slice(0, 10)).toBe('1990-01-15'));
  it('returns null for junk', () => expect(parseRecordDate('soon')).toBeNull());
});

describe('sign-up helpers', () => {
  it('gives phone-only accounts a placeholder email that never receives mail', () => {
    const e = placeholderEmail('+2348031234567');
    expect(e).toBe('2348031234567@phone.dandoev.app');
    expect(isPlaceholderEmail(e)).toBe(true);
    expect(isPlaceholderEmail('ada@gmail.com')).toBe(false);
  });
  it('normalises the phone or email the code goes to', () => {
    expect(signupTarget('phone', { phone: '0803 123 4567' })).toBe('+2348031234567');
    expect(signupTarget('phone', { phone: '12345' })).toBeNull();
    expect(signupTarget('email', { email: ' Ada@Gmail.com ' })).toBe('ada@gmail.com');
    expect(signupTarget('email', { email: '2348031234567@phone.dandoev.app' })).toBeNull();
  });
  it('masks emails', () => expect(maskEmail('adaeze@gmail.com')).toBe('ad••••@gmail.com'));
});
