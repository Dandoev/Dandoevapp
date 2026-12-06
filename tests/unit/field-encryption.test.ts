import { describe, it, expect, afterEach } from 'vitest';
import crypto from 'node:crypto';
import { encryptField, decryptField, isEncrypted, encryptOptional } from '@/lib/field-encryption';

const originalKey = process.env.FIELD_ENCRYPTION_KEY;
afterEach(() => {
  process.env.FIELD_ENCRYPTION_KEY = originalKey;
});

describe('field encryption (BVN, NIN, account numbers)', () => {
  it('encrypts and decrypts back to the original', () => {
    const enc = encryptField('22212345678');
    expect(isEncrypted(enc)).toBe(true);
    expect(enc).not.toContain('22212345678');
    expect(decryptField(enc)).toBe('22212345678');
  });

  it('uses a random IV, so the same value encrypts differently each time', () => {
    expect(encryptField('12345678901')).not.toBe(encryptField('12345678901'));
  });

  it('does not double-encrypt', () => {
    const enc = encryptField('12345678901');
    expect(encryptField(enc)).toBe(enc);
  });

  it('passes old plain-text values through when decrypting', () => {
    expect(decryptField('12345678901')).toBe('12345678901');
  });

  it('detects tampering', () => {
    const enc = encryptField('22212345678');
    const tampered = enc.slice(0, -4) + (enc.endsWith('AAAA') ? 'BBBB' : 'AAAA');
    expect(() => decryptField(tampered)).toThrow();
  });

  it('cannot be read with a different key', () => {
    const enc = encryptField('22212345678');
    process.env.FIELD_ENCRYPTION_KEY = crypto.randomBytes(32).toString('base64');
    expect(() => decryptField(enc)).toThrow();
  });

  it('refuses to store data when the key is missing', () => {
    delete process.env.FIELD_ENCRYPTION_KEY;
    expect(() => encryptField('22212345678')).toThrow(/FIELD_ENCRYPTION_KEY/);
  });

  it('rejects a key of the wrong length', () => {
    process.env.FIELD_ENCRYPTION_KEY = Buffer.from('too-short').toString('base64');
    expect(() => encryptField('x')).toThrow(/32 bytes/);
  });

  it('encryptOptional passes empty values through', () => {
    expect(encryptOptional(null)).toBeNull();
    expect(encryptOptional('')).toBeNull();
    expect(isEncrypted(encryptOptional('123'))).toBe(true);
  });

  it('supports 64-char hex-encoded 32-byte keys', () => {
    process.env.FIELD_ENCRYPTION_KEY = crypto.randomBytes(32).toString('hex');
    const enc = encryptField('22212345678');
    expect(isEncrypted(enc)).toBe(true);
    expect(decryptField(enc)).toBe('22212345678');
  });
});
