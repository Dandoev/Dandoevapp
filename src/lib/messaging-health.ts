import prisma from './prisma';
import logger from './logger';
import { getSetting } from './integration-settings';

/**
 * Is DandoEV able to send codes and messages (SMS through Termii, email through Resend)?
 *
 *  - messagingChecks(): the settings check shown in Admin → Integrations.
 *  - recordSendFailure(): called by the SMS and email senders when a send fails. It keeps the
 *    last failures and, when several happen close together, alerts the super admins.
 *  - checkSmsBalanceSoon(): after an SMS is sent, now and then, warns when the credit is low.
 */

export type Channel = 'sms' | 'email' | 'whatsapp';
export type CheckStatus = 'ok' | 'warn' | 'fail';
export type Check = { id: string; label: string; status: CheckStatus; detail: string };
export type SendFailure = { at: string; channel: Channel; error: string; to?: string };

/** Alert when this many sends on one channel fail within the window. */
export const ALERT_AFTER = 3;
const WINDOW_MS = 15 * 60_000;
/** Don't alert about the same channel again for this long. */
const ALERT_EVERY_MS = 60 * 60_000;
/** Warn when the SMS credit falls below this (naira). */
export const LOW_SMS_BALANCE = 2000;
const KEEP = 30;

const LOG_KEY = 'messaging_failures';
const ALERT_KEY = (c: string) => `messaging_alerted:${c}`;

function clean(v: string | undefined, fallback: string): string {
  return (v ?? '').replace(/^["']|["']$/g, '').trim() || fallback;
}

/** Resend's shared test sender can only email the Resend account's owner. */
export function isTestSender(from: string | undefined): boolean {
  const f = (from ?? '').toLowerCase();
  return !f || f.endsWith('@resend.dev');
}

/** Only the start and end of an address, for the log. */
function hide(to: string | undefined): string | undefined {
  if (!to) return undefined;
  if (to.includes('@')) {
    const [name, domain] = to.split('@');
    return `${name.slice(0, 2)}***@${domain}`;
  }
  const d = to.replace(/\D/g, '');
  return d.length > 6 ? `${d.slice(0, 4)}****${d.slice(-2)}` : '****';
}

async function readJson<T>(key: string, fallback: T): Promise<T> {
  const row = await prisma.systemConfig.findUnique({ where: { key } }).catch(() => null);
  if (!row) return fallback;
  try { return JSON.parse(row.value) as T; } catch { return fallback; }
}

async function writeJson(key: string, value: unknown) {
  const v = JSON.stringify(value);
  await prisma.systemConfig.upsert({ where: { key }, create: { key, value: v }, update: { value: v } });
}

export async function recentFailures(): Promise<SendFailure[]> {
  return readJson<SendFailure[]>(LOG_KEY, []);
}

/** Termii's account balance, or why it couldn't be read. */
export async function smsBalance(): Promise<{ amount: number; currency: string } | { error: string }> {
  const [apiKey, rawBase] = await Promise.all([getSetting('TERMII_API_KEY'), getSetting('TERMII_BASE_URL')]);
  if (!apiKey) return { error: 'TERMII_API_KEY is not set' };
  const base = clean(rawBase, 'https://v4.api.termii.com').replace(/\/+$/, '');
  try {
    const res = await fetch(`${base}/api/get-balance?api_key=${encodeURIComponent(apiKey.trim())}`, { signal: AbortSignal.timeout(10_000) });
    const data = (await res.json().catch(() => ({}))) as { balance?: number | string; currency?: string; message?: string };
    if (!res.ok || data.balance === undefined) return { error: data.message || `Termii answered ${res.status}` };
    return { amount: Number(data.balance), currency: data.currency || 'NGN' };
  } catch (e) {
    return { error: (e as Error).name === 'TimeoutError' ? 'Termii did not answer in 10 seconds' : (e as Error).message };
  }
}

/** The settings check for Admin → Integrations. Never returns a key itself. */
export async function messagingChecks(): Promise<Check[]> {
  const [termiiKey, sender, otpChannel, resendKey, from] = await Promise.all([
    getSetting('TERMII_API_KEY'),
    getSetting('TERMII_SENDER_ID'),
    getSetting('TERMII_OTP_CHANNEL'),
    getSetting('RESEND_API_KEY'),
    getSetting('RESEND_FROM_EMAIL'),
  ]);
  const checks: Check[] = [];

  checks.push(termiiKey
    ? { id: 'termii_key', label: 'SMS key (Termii)', status: 'ok', detail: `Set. Codes are sent as "${clean(sender, 'DandoEv')}" on the "${clean(otpChannel, 'dnd')}" route.` }
    : { id: 'termii_key', label: 'SMS key (Termii)', status: 'fail', detail: 'TERMII_API_KEY is not set, so no text messages or phone codes are sent.' });

  if (termiiKey) {
    const b = await smsBalance();
    checks.push('error' in b
      ? { id: 'termii_balance', label: 'SMS credit', status: 'fail', detail: `Couldn't read the Termii balance: ${b.error}. The key may be wrong.` }
      : b.amount < LOW_SMS_BALANCE
        ? { id: 'termii_balance', label: 'SMS credit', status: 'warn', detail: `${b.currency} ${b.amount.toLocaleString('en-NG')} left. Top up Termii soon: when it runs out, phone codes stop.` }
        : { id: 'termii_balance', label: 'SMS credit', status: 'ok', detail: `${b.currency} ${b.amount.toLocaleString('en-NG')} left.` });
  }

  checks.push(resendKey
    ? { id: 'resend_key', label: 'Email key (Resend)', status: 'ok', detail: 'Set.' }
    : { id: 'resend_key', label: 'Email key (Resend)', status: 'fail', detail: 'RESEND_API_KEY is not set, so no emails or email codes are sent.' });

  const fromAddr = clean(from, 'notifications@dandoev.com');
  checks.push(isTestSender(from)
    ? { id: 'resend_from', label: 'Email sender', status: 'fail', detail: `Emails are sent from ${from ? fromAddr : '(not set)'}, Resend's test address: it only reaches the Resend account's owner, so customers never get their email codes. Verify dandoev.com in Resend, then set RESEND_FROM_EMAIL to notifications@dandoev.com.` }
    : { id: 'resend_from', label: 'Email sender', status: 'ok', detail: `Emails are sent from ${fromAddr}. If the test email doesn't arrive, check that this domain is verified in Resend.` });

  const failures = await recentFailures();
  const lastHour = failures.filter((f) => Date.now() - new Date(f.at).getTime() < 60 * 60_000);
  checks.push(lastHour.length
    ? { id: 'recent', label: 'Failed sends in the last hour', status: lastHour.length >= ALERT_AFTER ? 'fail' : 'warn', detail: `${lastHour.length} failed. Latest: ${lastHour[0].channel.toUpperCase()}, "${lastHour[0].error}".` }
    : { id: 'recent', label: 'Failed sends in the last hour', status: 'ok', detail: 'None.' });

  return checks;
}

/** Tell the super admins, by app notice and by whichever of SMS/email isn't the broken one. */
async function alertAdmins(type: string, title: string, message: string, avoid?: Channel) {
  const { enqueueNotification } = await import('./queue');
  const admins = await prisma.user.findMany({
    where: { role: 'super_admin', customerStatus: { not: 'suspended' } },
    select: { id: true },
  });
  const channels = (['push', 'email', 'sms'] as const).filter((c) => c !== avoid);
  await Promise.all(admins.map((a) =>
    enqueueNotification({ userId: a.id, type, title, message, channels: [...channels], payload: { tab: 'integrations' } })
      .catch((error) => logger.warn({ error: error.message, adminId: a.id }, 'Could not send a messaging alert'))
  ));
  logger.warn({ type, admins: admins.length }, 'Messaging alert sent to admins');
}

/**
 * Note a failed send. Never throws: the caller's own error handling carries on as before.
 * When ALERT_AFTER failures on one channel land within 15 minutes, the super admins hear
 * about it (at most once an hour per channel).
 */
export async function recordSendFailure(channel: Channel, error: string, to?: string): Promise<void> {
  try {
    const now = new Date();
    const entry: SendFailure = { at: now.toISOString(), channel, error: error.slice(0, 300), to: hide(to) };
    const log = [entry, ...(await recentFailures())].slice(0, KEEP);
    await writeJson(LOG_KEY, log);

    const close = log.filter((f) => f.channel === channel && now.getTime() - new Date(f.at).getTime() < WINDOW_MS);
    if (close.length < ALERT_AFTER) return;
    const last = await readJson<{ at?: string }>(ALERT_KEY(channel), {});
    if (last.at && now.getTime() - new Date(last.at).getTime() < ALERT_EVERY_MS) return;
    // Mark first, so the alert's own email/SMS failing can't set off another alert.
    await writeJson(ALERT_KEY(channel), { at: now.toISOString() });

    const what = channel === 'email' ? 'Emails (and email sign-up codes)' : channel === 'sms' ? 'Text messages (and phone sign-up codes)' : 'WhatsApp messages';
    await alertAdmins(
      'messaging_failing',
      `${channel === 'email' ? 'Emails' : channel === 'sms' ? 'Text messages' : 'WhatsApp messages'} are failing`,
      `${what} failed ${close.length} times in the last 15 minutes. The latest error: "${entry.error}". Customers may not be getting their codes. Open Admin → Integrations to check the settings and send yourself a test.`,
      channel === 'whatsapp' ? undefined : channel,
    );
  } catch (e) {
    logger.warn({ error: (e as Error).message, channel }, 'Could not record a failed send');
  }
}

let balanceCheckedAt = 0;

/** After an SMS goes out: at most every 6 hours, warn the admins (once a day) if credit is low. */
export function checkSmsBalanceSoon(): void {
  if (Date.now() - balanceCheckedAt < 6 * 60 * 60_000) return;
  balanceCheckedAt = Date.now();
  (async () => {
    const b = await smsBalance();
    if ('error' in b || b.amount >= LOW_SMS_BALANCE) return;
    const last = await readJson<{ at?: string }>(ALERT_KEY('sms_balance'), {});
    if (last.at && Date.now() - new Date(last.at).getTime() < 24 * 60 * 60_000) return;
    await writeJson(ALERT_KEY('sms_balance'), { at: new Date().toISOString() });
    await alertAdmins(
      'sms_credit_low',
      'SMS credit is running low',
      `Termii has ${b.currency} ${b.amount.toLocaleString('en-NG')} left. When it runs out, customers stop getting their phone codes. Top up the Termii account.`,
      'sms',
    );
  })().catch((e) => logger.warn({ error: (e as Error).message }, 'SMS balance check failed'));
}
