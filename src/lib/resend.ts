import logger from './logger';
import { getSetting } from './integration-settings';
import { isPlaceholderEmail } from './signup-verification';
import { recordSendFailure } from './messaging-health';


/**
 * Send an email using Resend API.
 */
export async function sendEmail(to: string, subject: string, html: string) {
  // Phone-only accounts have a placeholder login email that can't receive mail.
  if (isPlaceholderEmail(to)) return;
  const RESEND_API_KEY = await getSetting('RESEND_API_KEY');
  const RESEND_FROM_EMAIL = (await getSetting('RESEND_FROM_EMAIL')) || 'notifications@dandoev.com';
  if (!RESEND_API_KEY) {
    logger.warn({ to, subject }, 'Resend API key missing, skipping email');
    if (process.env.NODE_ENV === 'production') await recordSendFailure('email', 'RESEND_API_KEY is not set', to);
    return;
  }

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${RESEND_API_KEY}`,
      },
      body: JSON.stringify({
        from: `DandoEv <${RESEND_FROM_EMAIL}>`,
        to: [to],
        subject: subject,
        html: html,
      }),
      signal: AbortSignal.timeout(15_000),
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.message || 'Failed to send email via Resend');
    }

    logger.info({ to, subject, resendId: data.id }, 'Email sent successfully via Resend');
    return data;
  } catch (error: any) {
    logger.error({ to, error: error.message }, 'Resend email dispatch failed');
    await recordSendFailure('email', error.name === 'TimeoutError' ? 'Resend did not answer in 15 seconds' : error.message, to);
    throw error;
  }
}
