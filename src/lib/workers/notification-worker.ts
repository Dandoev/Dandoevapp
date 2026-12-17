import { Job } from 'bullmq';
import logger from '../logger';
import prisma from '../prisma';
import { sendEmail } from '../resend';
import { sendSms } from '../termii';
import { sendApns, sendFcm } from '../native-push';

export async function processNotificationJob(job: Job) {
  const { userId, type, title, message, channels = ['email'], inApp = true, payload, to } = job.data as {
    userId: string;
    type: string;
    title: string;
    message: string;
    channels?: ('email' | 'sms' | 'push' | 'whatsapp')[];
    inApp?: boolean;
    payload?: Record<string, unknown>;
    to?: { email?: string | null; phone?: string | null };
  };

  logger.info({ jobId: job.id, userId, type, direct: !!to }, 'Processing notification job');

  // Someone without an account here (e.g. a guarantor): email / SMS / WhatsApp only.
  if (to) {
    for (const channel of channels) {
      if (channel === 'email' && to.email) await sendEmail(to.email, title, message);
      if (channel === 'sms' && to.phone) await sendSms(to.phone, message);
      if (channel === 'whatsapp' && to.phone) {
        const { sendWhatsApp } = await import('../termii');
        await sendWhatsApp(to.phone, message);
      }
    }
    return;
  }

  try {
    // 1. Fetch user to get email/phone
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      logger.error({ userId }, 'User not found for notification');
      throw new Error(`User ${userId} not found`);
    }

    // 2. Dispatch to channels. Each one on its own: a failing channel (e.g. email while the
    // sending domain isn't verified) must not stop the others or the in-app entry, and the job
    // isn't retried, since a retry would send the channels that worked again.
    const failed: string[] = [];
    for (const channel of channels) {
      try {
      switch (channel) {
        case 'email':
          await sendEmail(user.email, title, message);
          break;
        case 'sms':
          if (user.phone) await sendSms(user.phone, message);
          break;
        case 'push':
          if ((user as any).pushToken) {
            await sendPushNotification((user as any).pushToken, title, message, { type, ...(payload ?? {}) }, userId, (user as any).pushPlatform);
          } else {
            logger.info({ userId }, 'Push notification triggered but no token found');
          }
          break;
        case 'whatsapp':
          if (user.phone) {
            const { sendWhatsApp } = await import('../termii');
            await sendWhatsApp(user.phone, message);
          }
          break;
        default:
          logger.warn({ channel }, 'Unsupported notification channel');
      }
      } catch (err) {
        failed.push(channel);
        logger.warn({ jobId: job.id, userId, type, channel, error: (err as Error)?.message }, 'Notification channel failed; carrying on with the others');
      }
    }
    if (failed.length) logger.warn({ jobId: job.id, userId, type, failed }, 'Notification sent with some channels failing');

    // 3. Save to in-app Notification table (unless the caller already did)
    if (inApp) await prisma.notification.create({
      data: {
        userId,
        title,
        message,
        type,
        createdAt: new Date(),
      },
    });

  } catch (error: any) {
    logger.error({ jobId: job.id, error: error.message }, 'Notification job failed');
    throw error;
  }
}

async function sendPushNotification(token: string, title: string, body: string, extra: Record<string, unknown> = {}, userId?: string, platform?: string | null) {
  // Phones register their own Apple / Google token (no Expo account needed).
  if (platform === 'apns' || platform === 'apns-sandbox' || platform === 'fcm') {
    try {
      const msg = { title, body, data: extra };
      const result = platform === 'fcm' ? await sendFcm(token, msg) : await sendApns(token, msg, platform === 'apns-sandbox');
      if (result.ok) {
        logger.info({ userId, title, platform }, 'Push notification sent');
      } else {
        logger.error({ userId, platform, reason: result.reason }, 'Push notification refused');
        if (result.unregister && userId) {
          await prisma.user.updateMany({ where: { id: userId, pushToken: token }, data: { pushToken: null } }).catch(() => null);
        }
      }
    } catch (error: any) {
      logger.error({ userId, platform, error: error.message }, 'Failed to send push notification');
    }
    return;
  }

  // Older app versions registered an Expo token.
  try {
    const response = await fetch('https://exp.host/--/api/v2/push/send', {
      method: 'POST',
      headers: {
        'Accept': 'application/json',
        'Accept-encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        to: token,
        sound: 'default',
        title: title,
        body: body,
        data: extra,
        channelId: 'default', // created by the app: 'Payments and orders'
        priority: 'high',
      }),
    });

    const data = await response.json();
    if (!response.ok) {
       throw new Error(JSON.stringify(data));
    }
    // Expo answers 200 even when it can't deliver; the real result is in data.data.
    const ticket = Array.isArray(data?.data) ? data.data[0] : data?.data;
    if (ticket?.status === 'error') {
      const reason = ticket.details?.error ?? 'unknown';
      logger.error({ userId, reason, message: ticket.message }, 'Expo refused the push notification');
      // The app was removed or the token is stale: stop sending to it until the app registers again.
      if (reason === 'DeviceNotRegistered' && userId) {
        await prisma.user.updateMany({ where: { id: userId, pushToken: token }, data: { pushToken: null } }).catch(() => null);
      }
      return;
    }
    logger.info({ userId, title }, 'Push notification sent via Expo');
  } catch (error: any) {
    logger.error({ token, error: error.message }, 'Failed to send push notification');
  }
}
