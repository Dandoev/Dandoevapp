import { describe, it, expect, vi, beforeEach } from 'vitest';

// Dojah takes over the selfie + NIN check only once both keys are saved; until then Mono does.
const settings = vi.hoisted(() => new Map<string, string>());
vi.mock('@/lib/integration-settings', () => ({ getSetting: async (k: string) => settings.get(k) }));

import { decideDojah, dojahConfig, DojahError, dojahRefusalReason, stripDataUri } from '@/lib/dojah';

const matched = (match: boolean, confidence = 95) => ({ firstname: 'CHISOM', surname: 'UDEH', selfie_verification: { match, confidence_value: confidence } });
const live = (ok: boolean) => ({ liveness: { liveness_check: ok, liveness_probability: ok ? 97 : 12 }, face: { face_detected: true, multiface_detected: false } });

beforeEach(() => settings.clear());

describe('which provider runs the face check', () => {
  it('stays on Mono while the App ID or secret key is empty', async () => {
    expect(await dojahConfig()).toBeNull();
    settings.set('DOJAH_APP_ID', 'app_1');
    expect(await dojahConfig()).toBeNull();
    settings.delete('DOJAH_APP_ID');
    settings.set('DOJAH_SECRET_KEY', 'sk_1');
    expect(await dojahConfig()).toBeNull();
  });

  it('uses Dojah once both are saved: live by default, pass mark 90', async () => {
    settings.set('DOJAH_APP_ID', 'app_1');
    settings.set('DOJAH_SECRET_KEY', 'sk_1');
    expect(await dojahConfig()).toEqual({ appId: 'app_1', secretKey: 'sk_1', baseUrl: 'https://api.dojah.io', threshold: 90 });
  });

  it('follows the sandbox and pass-mark settings (ignoring a pass mark out of range)', async () => {
    settings.set('DOJAH_APP_ID', 'app_1');
    settings.set('DOJAH_SECRET_KEY', 'sk_1');
    settings.set('DOJAH_ENVIRONMENT', 'sandbox');
    settings.set('DOJAH_SELFIE_THRESHOLD', '80');
    expect(await dojahConfig()).toMatchObject({ baseUrl: 'https://sandbox.dojah.io', threshold: 80 });
    settings.set('DOJAH_SELFIE_THRESHOLD', '30');
    expect((await dojahConfig())?.threshold).toBe(90);
  });
});

describe('Dojah decision', () => {
  it('clears a matching, live selfie whose NIMC name matches the profile', () => {
    expect(decideDojah({ match: matched(true), liveness: live(true), nameMatched: true })).toEqual({ status: 'clear', reason: null });
  });
  it('blocks a face that does not match the NIMC photo', () => {
    expect(decideDojah({ match: matched(false, 40), liveness: live(true), nameMatched: true })).toEqual({ status: 'block', reason: 'face_not_matched' });
  });
  it('blocks a selfie that is not live, a missing face, or several faces', () => {
    expect(decideDojah({ match: matched(true), liveness: live(false), nameMatched: true }).reason).toBe('liveness_failed');
    expect(decideDojah({ match: matched(true), liveness: { face: { face_detected: false } }, nameMatched: true }).reason).toBe('no_face');
    expect(decideDojah({ match: matched(true), liveness: { face: { face_detected: true, multiface_detected: true } }, nameMatched: true }).reason).toBe('multiple_faces');
  });
  it('sends to staff when the name differs or liveness could not be checked', () => {
    expect(decideDojah({ match: matched(true), liveness: live(true), nameMatched: false })).toEqual({ status: 'attention', reason: 'name_mismatch' });
    expect(decideDojah({ match: matched(true), liveness: null, nameMatched: true })).toEqual({ status: 'attention', reason: 'liveness_unchecked' });
  });
  it('reads Dojah refusals', () => {
    expect(dojahRefusalReason(new DojahError('NIN not found', 404))).toBe('nin_not_found');
    expect(dojahRefusalReason(new DojahError('Invalid image supplied', 400))).toBe('no_face');
    expect(dojahRefusalReason(new DojahError('Something else', 400))).toBe('check_failed');
  });
  it('strips the data-URI prefix from images', () => {
    expect(stripDataUri('data:image/jpeg;base64,/9j/AAA')).toBe('/9j/AAA');
    expect(stripDataUri('/9j/AAA')).toBe('/9j/AAA');
  });
});
