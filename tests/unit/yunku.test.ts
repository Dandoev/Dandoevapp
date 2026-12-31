// Yunku swap cabinets: signing, callback checks and how their codes are read. No network, no database.
import crypto from 'node:crypto';
import net from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ default: {} }));
vi.mock('../../src/lib/prisma', () => ({ default: {} }));
const keys: Record<string, string> = {};
vi.mock('@/lib/integration-settings', () => ({ getSetting: async (k: string) => keys[k] }));
vi.mock('../../src/lib/integration-settings', () => ({ getSetting: async (k: string) => keys[k] }));

import { callbackToken, doorState, hoursFrom, swapOutcome, swapReport, tokenMatches, verifyYunkuCallback, yunkuCall, yunkuSign, yunkuTime, yunkuUser } from '@/lib/ops/yunku';
import { cardForms, tapTime } from '@/lib/ops/card-swap';

afterEach(() => { vi.unstubAllGlobals(); for (const k of Object.keys(keys)) delete keys[k]; });

describe('Yunku requests', () => {
  it('waits longer than Node does by default for a slow connection', () => {
    expect(net.getDefaultAutoSelectFamilyAttemptTimeout()).toBeGreaterThanOrEqual(2500);
  });
  it('signs sorted parameters, and keeps the trailing & when there are none', () => {
    const md5 = (s: string) => crypto.createHash('md5').update(s).digest('base64');
    expect(yunkuSign('1', 'k', '9', { b: '2', a: '1' })).toBe(md5('appId=1&apiKey=k&timeStamp=9&a=1&b=2'));
    expect(yunkuSign('1', 'k', '9', {})).toBe(md5('appId=1&apiKey=k&timeStamp=9&'));
  });
  it('sends only filled fields, signed in the headers, and unwraps data', async () => {
    Object.assign(keys, { YUNKU_APP_ID: '1', YUNKU_APP_KEY: 'k', YUNKU_BASE_URL: 'https://y.test/api/' });
    const fetch = vi.fn(async (_url: string, init: RequestInit) => {
      const h = init.headers as Record<string, string>;
      expect(Object.fromEntries(init.body as FormData)).toEqual({ port: '0', deviceCode: 'YK1' });
      expect(h.sign).toBe(yunkuSign('1', 'k', h.timeStamp, { deviceCode: 'YK1', port: '0' }));
      return Response.json({ code: 200, data: [{ doorId: 1 }] });
    });
    vi.stubGlobal('fetch', fetch);
    expect(await yunkuCall('getDeviceDetail', { deviceCode: 'YK1', port: 0, extra: null, empty: '' })).toEqual([{ doorId: 1 }]);
    expect(fetch.mock.calls[0][0]).toBe('https://y.test/api/v1/serviceApi/getDeviceDetail');
  });
  it('tells a refusal from no answer: after no answer a door may be open', async () => {
    Object.assign(keys, { YUNKU_APP_ID: '1', YUNKU_APP_KEY: 'k' });
    vi.stubGlobal('fetch', async () => Response.json({ code: 0, msg: '失败' }));
    await expect(yunkuCall('changeBattery')).rejects.toMatchObject({ code: 0, unsure: false });
    vi.stubGlobal('fetch', async () => { throw new Error('timeout'); });
    await expect(yunkuCall('changeBattery')).rejects.toMatchObject({ unsure: true });
  });
  it('does nothing without keys', async () => {
    await expect(yunkuCall('deviceList')).rejects.toMatchObject({ code: -1 });
  });
  it('gives each rider the same made-up id and number, not their own', () => {
    const a = yunkuUser('user-a');
    expect(a).toEqual(yunkuUser('user-a'));
    expect(a.openId).not.toBe(yunkuUser('user-b').openId);
    expect(a.phone).toMatch(/^1\d{10}$/);
    expect(JSON.stringify(a)).not.toContain('user-a');
  });
  it('writes times on their clock', () => expect(yunkuTime(new Date('2026-12-28T20:00:05Z'))).toBe('2026-12-29 04:00:05'));
});

describe('Yunku callbacks', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const fields = { type: '2', finishResult: '26', emptyPort: '9', note: '' };
  const sign = crypto.sign('RSA-SHA256', Buffer.from('emptyPort=9&finishResult=26&type=2'), privateKey).toString('base64');
  it('accepts their signature, with the key as PEM or bare', () => {
    expect(verifyYunkuCallback({ ...fields, sign, sign_type: 'RSA2' }, pem)).toBe(true);
    expect(verifyYunkuCallback({ ...fields, sign }, pem.replace(/-----.*?-----|\n/g, ''))).toBe(true);
  });
  it('refuses a changed field, no signature, or a broken key', () => {
    expect(verifyYunkuCallback({ ...fields, finishResult: '25', sign }, pem)).toBe(false);
    expect(verifyYunkuCallback(fields, pem)).toBe(false);
    expect(verifyYunkuCallback({ ...fields, sign }, 'nonsense')).toBe(false);
  });
  it('gives every swap its own address', () => {
    const t = callbackToken('key', 'swap:1');
    expect(tokenMatches(t, callbackToken('key', 'swap:1'))).toBe(true);
    expect(tokenMatches(t, callbackToken('key', 'swap:2'))).toBe(false);
    expect(tokenMatches('', t)).toBe(false);
  });
});

describe('Yunku readings', () => {
  it('reads a swap report, without inventing what is missing', () => {
    expect(swapReport({ finishResult: 26, emptyPort: '9', emptyBattery: 'bt1', emptyBatSoc: 0, fullPort: 2, fullBattery: 'BT2', fullBatSoc: '' }))
      .toEqual({ finishResult: 26, returnDoor: 9, returnedSerial: 'BT1', returnedSoc: 0, collectDoor: 2, issuedSerial: 'BT2', issuedSoc: null });
    expect(swapReport({ emptyBatSoc: 150 }).returnedSoc).toBeNull();
  });
  it('only 25 and 26 mean the rider has the new battery', () => {
    for (let c = 20; c <= 30; c++) expect(swapOutcome(c).ok).toBe(c === 25 || c === 26);
    expect(swapOutcome(21)).toMatchObject({ incident: false });
    expect(swapOutcome(24)).toMatchObject({ incident: true });
  });
  it('treats a door it does not understand as faulty', () => {
    expect([0, 1, 7, 2, 5, 6, 8, null].map(doorState)).toEqual([2, 0, 0, 1, 3, 3, 3, 3]);
  });
  it('reads opening hours only when they are plain', () => {
    expect(hoursFrom('8:00-22:00')).toEqual(['08:00', '22:00']);
    expect(hoursFrom('00:00 - 24:00')).toEqual(['00:00', '00:00']);
    expect(hoursFrom('all day')).toBeNull();
  });
});

describe('Cards tapped on a cabinet', () => {
  it('finds the same card however the reader writes it', () => {
    const saved = '000000001A2B3C4D';
    for (const raw of ['1A2B3C4D', '1a:2b:3c:4d', '4D3C2B1A', String(0x1a2b3c4d), String(0x4d3c2b1a).padStart(10, '0'), saved]) expect(cardForms(raw), raw).toContain(saved);
    expect(cardForms('1A2B3C4E')).not.toContain(saved);
    expect(cardForms('123')).toEqual([]);
  });
  it('reads their timestamps', () => {
    expect(tapTime('1766880000')).toBe(1766880000000);
    expect(tapTime('2026-12-29 04:00:05')).toBe(Date.parse('2026-12-28T20:00:05Z'));
    expect(tapTime('soon')).toBeNull();
  });
});
