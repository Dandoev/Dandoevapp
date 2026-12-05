import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import crypto from 'node:crypto';

vi.mock('@/lib/prisma', () => ({
  default: {
    integrationSetting: {
      findMany: async () => [],
    },
  },
}));

import { getMonoSecretKey, verifyMonoSignature } from '@/lib/mono';
import { sendSms } from '@/lib/termii';
import { clearSettingsCache } from '@/lib/integration-settings';

const ENV_KEYS = [
  'TERMII_API_KEY',
  'TERMII_BASE_URL',
  'TERMII_SENDER_ID',
  'TERMII_OTP_CHANNEL',
  'TERMII_SMS_CHANNEL',
  'NEXT_PUBLIC_MONO_ENVIRONMENT',
  'MONO_CONNECT_SECRET_KEY',
  'MONO_LOOKUP_SECRET_KEY',
  'MONO_PROVE_SECRET_KEY',
  'MONO_PAYMENTS_SECRET_KEY',
  'MONO_SANDBOX_CONNECT_SECRET_KEY',
  'MONO_SANDBOX_LOOKUP_SECRET_KEY',
  'MONO_SANDBOX_PROVE_SECRET_KEY',
  'MONO_SANDBOX_PAYMENTS_SECRET_KEY',
  'MONO_SECRET_KEY',
  'MONO_CONNECT_WEBHOOK_SECRET',
  'MONO_LOOKUP_WEBHOOK_SECRET',
  'MONO_PAYMENTS_WEBHOOK_SECRET',
  'MONO_PROVE_WEBHOOK_SECRET',
  'MONO_WEBHOOK_SECRET',
] as const;

const savedEnv: Record<string, string | undefined> = {};
const originalFetch = global.fetch;

beforeEach(() => {
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  clearSettingsCache();
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  clearSettingsCache();
  global.fetch = originalFetch;
  vi.restoreAllMocks();
});

describe('Mono product-scoped keys and webhook secrets', () => {
  it('selects live keys per scope by default', async () => {
    process.env.NEXT_PUBLIC_MONO_ENVIRONMENT = 'live';
    process.env.MONO_CONNECT_SECRET_KEY = 'live_connect_sec';
    process.env.MONO_LOOKUP_SECRET_KEY = 'live_lookup_sec';
    process.env.MONO_PROVE_SECRET_KEY = 'live_prove_sec';
    process.env.MONO_PAYMENTS_SECRET_KEY = 'live_payments_sec';
    process.env.MONO_SANDBOX_LOOKUP_SECRET_KEY = 'test_lookup_sec';

    expect(await getMonoSecretKey('connect')).toBe('live_connect_sec');
    expect(await getMonoSecretKey('lookup')).toBe('live_lookup_sec');
    expect(await getMonoSecretKey('prove')).toBe('live_prove_sec');
    expect(await getMonoSecretKey('payments')).toBe('live_payments_sec');
  });

  it('switches to sandbox keys when NEXT_PUBLIC_MONO_ENVIRONMENT=sandbox', async () => {
    process.env.NEXT_PUBLIC_MONO_ENVIRONMENT = 'sandbox';
    process.env.MONO_LOOKUP_SECRET_KEY = 'live_lookup_sec';
    process.env.MONO_SANDBOX_CONNECT_SECRET_KEY = 'test_connect_sec';
    process.env.MONO_SANDBOX_LOOKUP_SECRET_KEY = 'test_lookup_sec';
    process.env.MONO_SANDBOX_PROVE_SECRET_KEY = 'test_prove_sec';
    process.env.MONO_SANDBOX_PAYMENTS_SECRET_KEY = 'test_payments_sec';

    expect(await getMonoSecretKey('connect')).toBe('test_connect_sec');
    expect(await getMonoSecretKey('lookup')).toBe('test_lookup_sec');
    expect(await getMonoSecretKey('prove')).toBe('test_prove_sec');
    expect(await getMonoSecretKey('payments')).toBe('test_payments_sec');
  });

  it('verifies Mono webhook signatures across product webhook secrets', async () => {
    process.env.MONO_CONNECT_WEBHOOK_SECRET = 'wh_connect_secret';
    process.env.MONO_PROVE_WEBHOOK_SECRET = 'wh_prove_secret';
    const body = JSON.stringify({ event: 'mono.prove.data_verification_successful' });
    const hmac = crypto.createHmac('sha512', 'wh_prove_secret').update(body).digest('hex');

    expect(await verifyMonoSignature(body, 'wh_connect_secret')).toBe(true);
    expect(await verifyMonoSignature(body, hmac)).toBe(true);
    expect(await verifyMonoSignature(body, 'wrong_secret')).toBe(false);
  });
});

describe('Termii v4 configuration & channel routing', () => {
  it('uses TERMII_BASE_URL, strips quotes from TERMII_SENDER_ID, and selects TERMII_OTP_CHANNEL', async () => {
    process.env.TERMII_API_KEY = 'TL_test_key';
    process.env.TERMII_BASE_URL = 'https://v4.api.termii.com/';
    process.env.TERMII_SENDER_ID = '"OE Alert"';
    process.env.TERMII_OTP_CHANNEL = 'dnd';
    process.env.TERMII_SMS_CHANNEL = 'generic';

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ message_id: 'msg-123', message: 'Successfully Sent' }),
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const result = await sendSms('08031234567', 'Your code is 123456', 'otp');
    expect(result.message_id).toBe('msg-123');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://v4.api.termii.com/api/sms/send');
    const payload = JSON.parse(String(init.body));
    expect(payload.from).toBe('OE Alert');
    expect(payload.channel).toBe('dnd');
    expect(payload.to).toBe('2348031234567');
  });
});
