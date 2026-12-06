import { describe, it, expect, vi } from 'vitest';
import crypto from 'crypto';

vi.mock('@/lib/integration-settings', () => ({ getSetting: async () => undefined }));

import { normalizePem, sendApns, sendFcm } from '@/lib/native-push';

describe('native push keys', () => {
  it('rebuilds an Apple .p8 key pasted on one line so it can sign', () => {
    const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const flattened = pem.replace(/\n/g, ' ');
    const key = crypto.createPrivateKey(normalizePem(flattened));
    const sig = crypto.sign('sha256', Buffer.from('x'), { key, dsaEncoding: 'ieee-p1363' });
    expect(sig).toHaveLength(64); // ES256 signature for APNs
  });

  it('accepts a Firebase private key with escaped line breaks', () => {
    const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString().replace(/\n/g, '\n');
    expect(() => crypto.sign('RSA-SHA256', Buffer.from('x'), normalizePem(pem))).not.toThrow();
  });

  it('reports missing keys instead of throwing', async () => {
    expect(await sendApns('abc', { title: 't', body: 'b' })).toMatchObject({ ok: false, unregister: false });
    expect(await sendFcm('abc', { title: 't', body: 'b' })).toMatchObject({ ok: false, unregister: false });
  });
});
