import { describe, it, expect, vi, beforeEach } from 'vitest';
import crypto from 'node:crypto';

// Provider keys come from the settings module; give the tests known values.
const settings: Record<string, string | undefined> = {};
vi.mock('@/lib/integration-settings', () => ({
  getSetting: async (key: string) => settings[key],
}));

import { verifySmileWebhookSignature } from '@/lib/smileid';
import { verifyBytidSignature, mapAddressLink, extractAddressLink } from '@/lib/bytid';
import { verifyPaystackSignature } from '@/lib/webhook';
import { verifyMonoSignature } from '@/lib/mono';
import { detectFileType } from '@/lib/storage';

beforeEach(() => {
  for (const k of Object.keys(settings)) delete settings[k];
});

describe('Smile ID webhook signature', () => {
  const sign = (key: string, ts: string) => crypto.createHmac('sha256', key).update(ts + '1234' + 'sid_request').digest('base64');

  beforeEach(() => {
    settings.SMILE_ID_PARTNER_ID = '1234';
    settings.SMILE_ID_API_KEY = 'old-key,new-key';
  });

  it('accepts a correctly signed webhook (and rotated keys)', async () => {
    const ts = new Date().toISOString();
    expect(await verifySmileWebhookSignature(sign('new-key', ts), ts)).toBe(true);
    expect(await verifySmileWebhookSignature(sign('old-key', ts), ts)).toBe(true);
  });
  it('rejects a wrong key, a changed timestamp, a replay and missing headers', async () => {
    const ts = new Date().toISOString();
    const old = new Date(Date.now() - 3 * 86_400_000).toISOString();
    expect(await verifySmileWebhookSignature(sign('attacker', ts), ts)).toBe(false);
    expect(await verifySmileWebhookSignature(sign('new-key', ts), old)).toBe(false);
    expect(await verifySmileWebhookSignature(sign('new-key', old), old)).toBe(false);
    expect(await verifySmileWebhookSignature(null, null)).toBe(false);
  });
  it('rejects everything when Smile ID is not configured', async () => {
    delete settings.SMILE_ID_API_KEY;
    const ts = new Date().toISOString();
    expect(await verifySmileWebhookSignature(sign('', ts), ts)).toBe(false);
  });
});

describe('Bytid webhook signature', () => {
  const body = '{"type":"liveness.completed","data":{"id":"1"}}';
  const sign = (secret: string, t: number, raw = body) => `t=${t},v1=${crypto.createHmac('sha256', secret).update(`${t}.${raw}`).digest('hex')}`;
  const now = 1_800_000_000;
  it('accepts the right signature and rejects a changed body or wrong secret', async () => {
    settings.BYTID_WEBHOOK_SECRET = 'whsec_test';
    expect(await verifyBytidSignature(body, sign('whsec_test', now), now)).toBe(true);
    expect(await verifyBytidSignature(body.replace('"1"', '"2"'), sign('whsec_test', now), now)).toBe(false);
    expect(await verifyBytidSignature(body, sign('attacker', now), now)).toBe(false);
    expect(await verifyBytidSignature(body, null, now)).toBe(false);
    expect(await verifyBytidSignature(body, 'garbage', now)).toBe(false);
  });
  it('rejects a replayed (old) signature', async () => {
    settings.BYTID_WEBHOOK_SECRET = 'whsec_test';
    expect(await verifyBytidSignature(body, sign('whsec_test', now - 301), now)).toBe(false);
  });
  it('rejects everything when Bytid is not configured', async () => {
    delete settings.BYTID_WEBHOOK_SECRET;
    expect(await verifyBytidSignature(body, sign('', now), now)).toBe(false);
  });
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
  it('never accepts a webhook signed with an empty secret', async () => {
    const body = '{"event":"mono.events.account_updated"}';
    expect(await verifyMonoSignature(body, crypto.createHmac('sha512', '').update(body).digest('hex'))).toBe(false);
  });
});

describe('Bytid address link mapping', () => {
  it.each([
    [{ status: 'pending', result: null }, 'requested', false],
    [{ status: 'completed', result: 'verified' }, 'verified', false],
    [{ status: 'completed', result: 'partial' }, 'verified', true],
    [{ status: 'completed', result: 'failed' }, 'not_verified', false],
    [{ status: 'expired', result: null }, 'unable_to_verify', false],
  ] as const)('%o', (link, status, flagged) => {
    expect(mapAddressLink(link as any)).toEqual({ status, flagged });
  });
  it('keeps where the phone was and why', () => {
    const r = extractAddressLink({ id: 'x', status: 'completed', result: 'partial', reasons: ['far_from_address'], location: { latitude: 6.6, longitude: 3.35, distance_m: 420 } });
    expect(r).toMatchObject({ taskStatus: 'completed:partial', agentLatitude: 6.6, agentLongitude: 3.35, distanceMeters: 420, agentNotes: ['far_from_address'] });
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
