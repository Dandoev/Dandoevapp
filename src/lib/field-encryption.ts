// ============================================================
// Field-level encryption for sensitive identifiers (BVN, NIN, account numbers)
// AES-256-GCM. Key: FIELD_ENCRYPTION_KEY = 32 random bytes, base64-encoded.
//   Generate one with:  node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
// Stored format: "enc:v1:<iv>:<authTag>:<ciphertext>" (each part base64).
// ============================================================
import crypto from 'crypto';

const PREFIX = 'enc:v1:';

function getKey(): Buffer {
  const raw = process.env.FIELD_ENCRYPTION_KEY?.trim();
  if (!raw) {
    throw new Error('FIELD_ENCRYPTION_KEY is not set — refusing to store sensitive data unencrypted.');
  }
  const key = /^[0-9a-fA-F]{64}$/.test(raw) ? Buffer.from(raw, 'hex') : Buffer.from(raw, 'base64');
  if (key.length !== 32) {
    throw new Error('FIELD_ENCRYPTION_KEY must be 32 bytes (base64-encoded or 64 hex characters).');
  }
  return key;
}

export function isEncrypted(value: string | null | undefined): boolean {
  return !!value && value.startsWith(PREFIX);
}

/** Encrypt a value. Already-encrypted values are returned unchanged. */
export function encryptField(value: string): string {
  if (isEncrypted(value)) return value;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString('base64')}:${tag.toString('base64')}:${ciphertext.toString('base64')}`;
}

/** Decrypt a value produced by encryptField. Legacy plaintext values are returned as-is. */
export function decryptField(value: string): string {
  if (!isEncrypted(value)) return value;
  const [ivB64, tagB64, dataB64] = value.slice(PREFIX.length).split(':');
  const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, 'base64')), decipher.final()]).toString('utf8');
}

/** Encrypt when a value is present; pass null/undefined/empty through. */
export function encryptOptional(value: string | null | undefined): string | null {
  return value ? encryptField(value) : null;
}
