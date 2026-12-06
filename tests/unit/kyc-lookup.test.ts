import { describe, expect, it } from 'vitest';
import { namesMatch } from '@/lib/bvn-matching';
import { ninFullName, parseMonoRecordDate, type MonoNinIdentity } from '@/lib/mono';
import { isPlaceholderEmail, maskEmail, placeholderEmail, signupTarget } from '@/lib/signup-verification';

describe('Mono NIN lookup helpers', () => {
  it('builds full name from Mono NIN fields', () => {
    const rec: MonoNinIdentity = { first_name: 'ADAEZE', middle_name: 'TEST', last_name: 'OKAFOR' };
    expect(ninFullName(rec)).toBe('ADAEZE TEST OKAFOR');
  });

  it('supports surname/firstname aliases from NIMC/Mono', () => {
    const rec: MonoNinIdentity = { firstname: 'Adaeze', middlename: 'Chioma', surname: 'Okafor' };
    expect(ninFullName(rec)).toBe('Adaeze Chioma Okafor');
    expect(namesMatch({ firstName: 'Adaeze', lastName: 'Okafor' }, { first_name: rec.firstname, middle_name: rec.middlename, last_name: rec.surname })).toBe(true);
  });

  it('rejects mismatched person', () => {
    expect(namesMatch({ firstName: 'Adaeze', lastName: 'Okafor' }, { first_name: 'John', last_name: 'Adebayo' })).toBe(false);
  });
});

describe('parseMonoRecordDate', () => {
  it('reads ISO dates', () => expect(parseMonoRecordDate('1990-01-15')?.toISOString().slice(0, 10)).toBe('1990-01-15'));
  it('reads DD-MM-YYYY', () => expect(parseMonoRecordDate('15-01-1990')?.toISOString().slice(0, 10)).toBe('1990-01-15'));
  it('returns null for junk', () => expect(parseMonoRecordDate('soon')).toBeNull());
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
