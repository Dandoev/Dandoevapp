import logger from './logger';
import { getSetting } from './integration-settings';
import { checkSmsBalanceSoon, recordSendFailure } from './messaging-health';

function cleanSetting(v: string | undefined, fallback: string): string {
  const cleaned = (v ?? '').replace(/^["']|["']$/g, '').trim();
  return cleaned || fallback;
}

function formatTermiiPhone(to: string): string {
  const digits = to.replace(/[^\d+]/g, '');
  if (digits.startsWith('+')) return digits.slice(1);
  if (/^0[789]\d{9}$/.test(digits)) return `234${digits.slice(1)}`;
  return digits;
}

/**
 * Send an SMS or OTP using Termii API.
 * Uses TERMII_BASE_URL, TERMII_SENDER_ID, and TERMII_OTP_CHANNEL / TERMII_SMS_CHANNEL.
 */
export async function sendSms(to: string, message: string, mode: 'otp' | 'sms' = 'sms') {
  const [TERMII_API_KEY, rawSender, rawBaseUrl, otpChannel, smsChannel] = await Promise.all([
    getSetting('TERMII_API_KEY'),
    getSetting('TERMII_SENDER_ID'),
    getSetting('TERMII_BASE_URL'),
    getSetting('TERMII_OTP_CHANNEL'),
    getSetting('TERMII_SMS_CHANNEL'),
  ]);

  if (!TERMII_API_KEY) {
    logger.warn({ to }, 'Termii API key missing, skipping SMS');
    if (process.env.NODE_ENV === 'production') await recordSendFailure('sms', 'TERMII_API_KEY is not set', to);
    return;
  }

  const senderId = cleanSetting(rawSender, 'DandoEv');
  const baseUrl = cleanSetting(rawBaseUrl, 'https://v4.api.termii.com').replace(/\/+$/, '');
  const channel =
    mode === 'otp'
      ? cleanSetting(otpChannel || smsChannel, 'dnd')
      : cleanSetting(smsChannel || otpChannel, 'dnd');

  // Ensure phone number is in international format without '+'
  const formattedPhone = formatTermiiPhone(to);

  try {
    const response = await fetch(`${baseUrl}/api/sms/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        to: formattedPhone,
        from: senderId,
        sms: message,
        type: 'plain',
        channel,
        api_key: TERMII_API_KEY.trim(),
      }),
      signal: AbortSignal.timeout(15_000),
    });

    const data = await response.json().catch(() => ({} as Record<string, any>));

    if (!response.ok || (data.code && data.code !== 'ok')) {
      throw new Error(data.message || `Failed to send SMS via Termii (HTTP ${response.status})`);
    }

    logger.info({ to, channel, messageId: data.message_id }, 'SMS sent successfully via Termii');
    checkSmsBalanceSoon();
    return data;
  } catch (error: any) {
    logger.error({ to, channel, baseUrl, error: error.message }, 'Termii SMS dispatch failed');
    await recordSendFailure('sms', error.name === 'TimeoutError' ? 'Termii did not answer in 15 seconds' : error.message, to);
    throw error;
  }
}

/**
 * Send a WhatsApp message using Termii API.
 */
export async function sendWhatsApp(to: string, message: string) {
  const [TERMII_API_KEY, rawSender, rawBaseUrl] = await Promise.all([
    getSetting('TERMII_API_KEY'),
    getSetting('TERMII_SENDER_ID'),
    getSetting('TERMII_BASE_URL'),
  ]);
  if (!TERMII_API_KEY) {
    logger.warn({ to }, 'Termii API key missing, skipping WhatsApp');
    return;
  }

  const senderId = cleanSetting(rawSender, 'DandoEv');
  const baseUrl = cleanSetting(rawBaseUrl, 'https://v4.api.termii.com').replace(/\/+$/, '');
  const formattedPhone = formatTermiiPhone(to);

  try {
    const response = await fetch(`${baseUrl}/api/sms/send`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        to: formattedPhone,
        from: senderId,
        sms: message,
        type: 'plain',
        channel: 'whatsapp',
        api_key: TERMII_API_KEY.trim(),
      }),
      signal: AbortSignal.timeout(15_000),
    });

    const data = await response.json().catch(() => ({} as Record<string, any>));

    if (!response.ok || (data.code && data.code !== 'ok')) {
      throw new Error(data.message || `Failed to send WhatsApp via Termii (HTTP ${response.status})`);
    }

    logger.info({ to, messageId: data.message_id }, 'WhatsApp sent successfully via Termii');
    return data;
  } catch (error: any) {
    logger.error({ to, error: error.message }, 'Termii WhatsApp dispatch failed');
    await recordSendFailure('whatsapp', error.message, to);
    throw error;
  }
}
