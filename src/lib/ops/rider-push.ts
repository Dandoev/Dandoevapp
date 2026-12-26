// ============================================================
// Rider alerts + push notifications for the DandoEv Riders app.
// Every rider alert is saved (the app's Alerts tab) and pushed to each phone the
// rider is signed in on: FCM for Android, APNs straight to Apple for iPhone (the
// same .p8 key as the DandoEv app, sent with the Rider app's bundle ID).
// Keys: Admin → Integrations → Push notifications (shared with the DandoEv app).
// ============================================================
import crypto from 'crypto';
import prisma from '../prisma';
import logger from '../logger';
import { sendApns, sendFcm, type PushResult } from '../native-push';

/** The Rider app's iOS bundle ID (APNs topic). */
export const RIDER_APNS_TOPIC = process.env.RIDER_APNS_BUNDLE_ID?.trim() || 'com.dandoev.riderapp';

export const RIDER_PUSH_PLATFORMS = ['fcm', 'apns', 'apns-sandbox'] as const;
export type RiderPushPlatform = (typeof RIDER_PUSH_PLATFORMS)[number];

export interface RiderAlertInput {
  userId: string;
  kind: 'road' | 'security' | 'battery' | 'swap' | 'service';
  title: string;
  body: string;
  /** call_support | open_station:<id> | open_service | open_emergency */
  action?: string | null;
  /** Road alerts: one per rider per hazard. */
  hazardId?: string | null;
}

/**
 * Save an alert and push it to the rider's phones. Returns false when a road alert
 * for that hazard already existed (nothing new sent). Never throws on push problems.
 */
export async function alertRider(a: RiderAlertInput): Promise<boolean> {
  if (a.hazardId) {
    const seen = await prisma.opsRiderAlert.findUnique({ where: { userId_hazardId: { userId: a.userId, hazardId: a.hazardId } } });
    if (seen) return false;
  }
  const alert = await prisma.opsRiderAlert.create({
    data: { userId: a.userId, kind: a.kind, title: a.title, body: a.body, action: a.action ?? null, hazardId: a.hazardId ?? null },
  });
  // Don't hold up the caller (a swap, a hazard approval) on Apple or Google.
  void pushToRider(a.userId, { title: a.title, body: a.body, data: { type: 'rider_alert', alertId: alert.id, kind: a.kind, action: a.action ?? '' } });
  return true;
}

/** Push to every phone the rider is signed in on. Dead tokens are cleared. */
export async function pushToRider(userId: string, msg: { title: string; body: string; data?: Record<string, unknown> }): Promise<number> {
  try {
    const sessions = await prisma.opsRiderSession.findMany({
      where: { userId, revokedAt: null, pushToken: { not: null } },
      select: { id: true, pushToken: true, pushPlatform: true },
    });
    let sent = 0;
    for (const s of sessions) {
      let r: PushResult;
      try {
        r = s.pushPlatform === 'fcm'
          ? await sendFcm(s.pushToken!, msg)
          : await sendApns(
            s.pushToken!,
            // The app's Firebase plugin only handles notifications that carry a message ID:
            // with it, a direct-to-Apple push shows while the app is open, refreshes Alerts
            // and opens Alerts when tapped, the same as one sent through Firebase.
            { ...msg, data: { ...(msg.data ?? {}), 'gcm.message_id': `rider-${Date.now()}-${crypto.randomUUID().slice(0, 8)}` } },
            s.pushPlatform === 'apns-sandbox',
            RIDER_APNS_TOPIC,
          );
      } catch (e) {
        r = { ok: false, reason: (e as Error).message, unregister: false };
      }
      if (r.ok) sent++;
      else {
        logger.warn({ userId, sessionId: s.id, platform: s.pushPlatform, reason: r.reason }, 'Rider push failed');
        if (r.unregister) await prisma.opsRiderSession.update({ where: { id: s.id }, data: { pushToken: null, pushPlatform: null } }).catch(() => null);
      }
    }
    return sent;
  } catch (e) {
    logger.error({ userId, error: (e as Error).message }, 'Rider push failed');
    return 0;
  }
}

/** The app registers (or refreshes) this phone's push token for its session. */
export async function saveRiderPushToken(sessionId: string, token: unknown, platform: unknown) {
  const t = typeof token === 'string' ? token.trim() : '';
  if (t.length < 10 || t.length > 4096) throw new Error('Invalid push token.');
  if (!RIDER_PUSH_PLATFORMS.includes(platform as RiderPushPlatform)) throw new Error('Invalid push platform.');
  // A phone has one token: drop it from any older session (e.g. signed in before).
  await prisma.opsRiderSession.updateMany({ where: { pushToken: t, id: { not: sessionId } }, data: { pushToken: null, pushPlatform: null } });
  await prisma.opsRiderSession.update({ where: { id: sessionId }, data: { pushToken: t, pushPlatform: platform as string } });
}
