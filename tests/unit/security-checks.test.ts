import { describe, it, expect, vi, beforeEach } from 'vitest';
import crypto from 'node:crypto';

// Provider keys come from the settings module; give the tests known values.
const settings: Record<string, string | undefined> = {};
vi.mock('@/lib/integration-settings', () => ({
  getSetting: async (key: string) => settings[key],
}));

import { verifyPaystackSignature } from '@/lib/webhook';
import { verifyMonoSignature } from '@/lib/mono';
import { detectFileType } from '@/lib/storage';

beforeEach(() => {
  for (const k of Object.keys(settings)) delete settings[k];
});

describe('Paystack webhook signature', () => {
  const body = '{"event":"charge.success","data":{"reference":"abc"}}';
  it('accepts the right signature and rejects a forged one', async () => {
    settings.PAYSTACK_SECRET_KEY = 'sk_test_123';
    const sig = crypto.createHmac('sha512', 'sk_test_123').update(body).digest('hex');
    expect(await verifyPaystackSignature(body, sig)).toBe(true);
    expect(await verifyPaystackSignature(body, crypto.createHmac('sha512', 'wrong').update(body).digest('hex'))).toBe(false);
  });
  it('rejects everything when Paystack is not configured', async () => {
    expect(await verifyPaystackSignature(body, crypto.createHmac('sha512', '').update(body).digest('hex'))).toBe(false);
  });
});

describe('Mono webhook signature', () => {
  const body = '{"event":"mono.prove.data_verification_successful"}';
  it('accepts valid secret header or HMAC-SHA512 signature and rejects forged ones', async () => {
    settings.MONO_WEBHOOK_SECRET = 'mono_sec_wh_test';
    const sig = crypto.createHmac('sha512', 'mono_sec_wh_test').update(body).digest('hex');
    expect(await verifyMonoSignature(body, 'mono_sec_wh_test')).toBe(true);
    expect(await verifyMonoSignature(body, sig)).toBe(true);
    expect(await verifyMonoSignature(body, 'wrong-secret')).toBe(false);
    expect(await verifyMonoSignature(body, '')).toBe(false);
  });

  it('never accepts a webhook signed with an empty secret', async () => {
    expect(await verifyMonoSignature(body, crypto.createHmac('sha512', '').update(body).digest('hex'))).toBe(false);
  });
});

describe('uploaded file type detection (by content, not file name)', () => {
  const pad = (b: Buffer) => Buffer.concat([b, Buffer.alloc(16)]);
  it.each([
    ['JPEG', pad(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg'],
    ['PNG', pad(Buffer.from([0x89, 0x50, 0x4e, 0x47])), 'image/png'],
    ['PDF', pad(Buffer.from('%PDF-1.7')), 'application/pdf'],
    ['WebP', Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 ')]), 'image/webp'],
    ['MP4', Buffer.concat([Buffer.from([0, 0, 0, 0x20]), Buffer.from('ftypisom'), Buffer.alloc(8)]), 'video/mp4'],
    ['MOV', Buffer.concat([Buffer.from([0, 0, 0, 0x14]), Buffer.from('ftypqt  '), Buffer.alloc(8)]), 'video/quicktime'],
    ['HTML renamed to .png', pad(Buffer.from('<html><script>')), null],
    ['Windows program', pad(Buffer.from('MZ\x90\x00')), null],
    ['too small', Buffer.from([0xff, 0xd8]), null],
  ])('%s', (_name, buf, expected) => {
    expect(detectFileType(buf)).toBe(expected);
  });
});
