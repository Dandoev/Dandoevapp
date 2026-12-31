// ============================================================
// DandoEv Riders app API (/api/rider/*). Contract: rider-app/lib/core/network/mock_backend.dart
//
//   POST /auth/start      { chassis } | { phone }  → { requestId, maskedPhone }
//   POST /auth/verify     { requestId, code }      → { token, bike, lockedOut }   (lockedOut: why, or null)
//   POST /auth/sign-out
//   GET  /bike
//   GET  /stations        GET /stations/:id
//   GET  /stations/by-code?code=                    (the code scanned on a cabinet → its station)
//   POST /swaps           { stationId?, doorCode? } (Idempotency-Key header; no code: the cabinet picks the doors)
//   GET  /swaps           GET /swaps/active        GET /swaps/:id
//   GET  /trips?before=   GET /trips/:id           (one ride, with its route)
//   GET  /trips/:id/map?dark=1                      (a small picture of the route, PNG)
//   GET  /trips/history?month=2026-12               (a month of rides: battery used, places, totals)
//   GET  /live                                     (speed, mode and the ride under way)
//   POST /commands        { kind: lock | unlock | locate | alarm | mode, value? }   GET /commands/:id
//   GET  /security        POST /security/auto-lock { minutes }  /security/stolen { note }  /security/alarms/:id/dismiss
//   GET  /service         POST /service/book { type, preferredOn, note }  /service/check { items, note }   DELETE /service/book
//   GET  /faults          POST /faults { area, part, note, canRide } (Idempotency-Key header)
//   POST /faults/:id/files (multipart, one photo or video in "file")
//   GET  /service-centres
//   GET  /alerts          POST /alerts/read
//   GET  /plan            POST /plan/pay { paymentId, amount }   (from the wallet)
//   GET  /emergency       POST /emergency { lat, lng }  /emergency/safe  /emergency/contact { name, phone, tellOnFall }   DELETE /emergency/contact
//   GET  /hazards                                   (approved and still live, for the map)
//   POST /hazards         { type, lat, lng, note, hasPhoto }
//   POST /push-token      { token, platform: fcm | apns | apns-sandbox }  (this phone's push token)
//   GET|POST|DELETE /account/deletion-request   (same queue as the DandoEv app: Admin → Account Deletions)
//   /wallet/* and /banks: the rider's DandoEv wallet (fund, withdraw, history); see lib/ops/rider-wallet.ts
//
// More than 3 missed plan payments: everything but sign-in, emergency and push-token answers
// 403 { code: 'payments_locked' } until they pay in the DandoEv app (lib/ops/rider-lock.ts).
//
// Riders control only their own bike, within the rules in lib/ops/rider-control.ts: never
// while it's moving, and never undoing a lock made by staff. Nothing here reveals battery
// serials, custody (BAT-07) or health (admin only).
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import logger from '@/lib/logger';
import { RiderAuthError, riderFromToken, signOutRider, startRiderSignIn, startRiderSignInByPhone, verifyRiderSignIn } from '@/lib/ops/rider-auth';
import { createHazard, markAlertsRead, riderAlerts, riderBike, riderHazards, riderStation, riderStations, riderSwaps } from '@/lib/ops/rider-views';
import { openWhenLocked, riderPaymentLock } from '@/lib/ops/rider-lock';
import { rideMap } from '@/lib/ops/ride-map';
import { riderHistory, riderTrip, riderTrips } from '@/lib/ops/trips';
import { dismissAlarm, reportStolen, requestRiderCommand, riderCommand, RiderControlError, riderLive, riderSecurity, setAutoLock } from '@/lib/ops/rider-control';
import { askForHelp, removeContact, riderEmergency, saveContact, sayImOk } from '@/lib/ops/emergency';
import { payPlan, riderPlan } from '@/lib/ops/rider-plan';
import { bookService, cancelService, riderService, saveCheck } from '@/lib/ops/service';
import { addFaultFile, FAULT_FILE_MAX_MB, faultForUpload, reportFault, riderCentres, riderFaults } from '@/lib/ops/repairs';
import { activeSwap, cabinetFromCode, startSwap, swapView, SwapError } from '@/lib/ops/swap-engine';
import { getOpsSettings } from '@/lib/ops/settings';
import { cancelDeletion, deletionStatus, requestDeletion } from '@/lib/account-deletion-requests';
import { saveRiderPushToken } from '@/lib/ops/rider-push';
import { riderWallet } from '@/lib/ops/rider-wallet';

type Ctx = { params: Promise<{ path: string[] }> };

const json = (data: unknown, status = 200) => NextResponse.json(data, { status });
const fail = (status: number, error: string, code?: string) => json({ error, code }, status);

/** The answer for a rider locked out for missed payments, or null to carry on. */
async function lockedOut(userId: string, path: string[]) {
  const why = openWhenLocked(path) ? null : await riderPaymentLock(userId);
  return why ? fail(403, why, 'payments_locked') : null;
}

async function body(req: NextRequest): Promise<Record<string, unknown>> {
  try {
    const b = await req.json();
    return b && typeof b === 'object' ? b : {};
  } catch {
    return {};
  }
}

export async function GET(req: NextRequest, ctx: Ctx) {
  const path = (await ctx.params).path;
  const rider = await riderFromToken(req.headers.get('authorization'));
  if (!rider) return fail(401, 'Please sign in again.', 'unauthorised');
  try {
    const locked = await lockedOut(rider.userId, path);
    if (locked) return locked;
    const wallet = await riderWallet(req, 'GET', path, rider.userId);
    if (wallet) return wallet;
    switch (path[0]) {
      case 'bike':
        return json(await riderBike(rider.userId, rider.bikeUnitId));
      case 'stations': {
        if (path[1] === 'by-code') {
          const c = await cabinetFromCode(req.nextUrl.searchParams.get('code') ?? '');
          const s = c ? await riderStation(rider.bikeUnitId, c.id) : null;
          return s ? json(s) : fail(404, "That isn't a DandoEv cabinet code. Scan the code on the cabinet.", 'bad_code');
        }
        if (path[1]) {
          const s = await riderStation(rider.bikeUnitId, path[1]);
          return s ? json(s) : fail(404, 'Station not found');
        }
        return json(await riderStations(rider.bikeUnitId));
      }
      case 'swaps': {
        if (!path[1]) return json(await riderSwaps(rider.userId));
        if (path[1] === 'active') return json({ swap: await activeSwap(rider.userId) });
        const v = await swapView(path[1], rider.userId);
        return v ? json(v) : fail(404, 'Swap not found');
      }
      case 'trips': {
        if (!path[1]) return json(await riderTrips(rider.userId, rider.bikeUnitId, req.nextUrl.searchParams.get('before')));
        if (path[1] === 'history') return json(await riderHistory(rider.userId, rider.bikeUnitId, req.nextUrl.searchParams.get('month')));
        if (path[2] === 'map') {
          const png = await rideMap(rider.userId, rider.bikeUnitId, path[1], req.nextUrl.searchParams.get('dark') === '1');
          return png ? new NextResponse(new Uint8Array(png), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'private, no-store' } }) : fail(404, 'No route for this ride');
        }
        const t = await riderTrip(rider.userId, rider.bikeUnitId, path[1]);
        return t ? json(t) : fail(404, 'Ride not found');
      }
      case 'live':
        return json(await riderLive(rider.userId, rider.bikeUnitId));
      case 'security':
        return json(await riderSecurity(rider.userId, rider.bikeUnitId));
      case 'commands': {
        const c = path[1] ? await riderCommand(rider.userId, path[1]) : null;
        return c ? json(c) : fail(404, 'Not found');
      }
      case 'service':
        return json(await riderService(rider.userId, rider.bikeUnitId));
      case 'faults':
        return json(await riderFaults(rider.userId, rider.bikeUnitId));
      case 'hazards':
        return json(await riderHazards());
      case 'service-centres':
        return json(await riderCentres(rider.bikeUnitId));
      case 'plan':
        return json(await riderPlan(rider.userId, rider.bikeUnitId));
      case 'emergency':
        return json(await riderEmergency(rider.userId));
      case 'alerts':
        return json(await riderAlerts(rider.userId));
      case 'account':
        if (path[1] === 'deletion-request') return json(await deletionStatus(rider.userId));
        break;
    }
    return fail(404, 'Not found');
  } catch (e) {
    logger.error({ error: (e as Error).message, path }, 'Rider API GET failed');
    return fail(500, 'Something went wrong. Please try again.');
  }
}

export async function POST(req: NextRequest, ctx: Ctx) {
  const path = (await ctx.params).path;
  // Wallet: the DandoEv app's own handlers, which read the body themselves.
  if (path[0] === 'wallet' || path[0] === 'banks') {
    const rider = await riderFromToken(req.headers.get('authorization'));
    if (!rider) return fail(401, 'Please sign in again.', 'unauthorised');
    try {
      const locked = await lockedOut(rider.userId, path);
      if (locked) return locked;
      return (await riderWallet(req, 'POST', path, rider.userId)) ?? fail(404, 'Not found');
    } catch (e) {
      logger.error({ error: (e as Error).message, path }, 'Rider wallet POST failed');
      return fail(500, 'Something went wrong. Please try again.');
    }
  }
  // A photo or video for a fault report: a file, not JSON. Everything is checked before it's read.
  if (path[0] === 'faults' && path[1] && path[2] === 'files') {
    const rider = await riderFromToken(req.headers.get('authorization'));
    if (!rider) return fail(401, 'Please sign in again.', 'unauthorised');
    const tooBig = () => fail(413, `That file is too large. Photos and videos can be up to ${FAULT_FILE_MAX_MB} MB.`, 'too_big');
    try {
      const locked = await lockedOut(rider.userId, path);
      if (locked) return locked;
      const rl = await checkRateLimit(`rider-fault-file:${rider.userId}`, { maxRequests: 40, windowSeconds: 3600 });
      if (!rl.allowed) return fail(429, 'Please wait a little before sending more.', 'rate_limited');
      const fault = await faultForUpload(rider.userId, path[1]);
      if (Number(req.headers.get('content-length') ?? 0) > (FAULT_FILE_MAX_MB + 1) * 1024 * 1024) return tooBig();
      const file = (await req.formData().catch(() => null))?.get('file');
      if (!file || typeof file === 'string') return fail(400, 'That file didn’t arrive. Please try again.', 'bad_file');
      return json(await addFaultFile(fault, Buffer.from(await file.arrayBuffer())));
    } catch (e) {
      if (e instanceof RiderControlError) return fail(e.status, e.message, e.code);
      logger.error({ error: (e as Error).message, path }, 'Rider fault file failed');
      return fail(500, 'We couldn’t save that file. Please try again.');
    }
  }
  const b = await body(req);
  const ip = getClientIp(req);

  try {
    // ---- sign-in (no session yet) ----
    if (path[0] === 'auth' && path[1] === 'start') {
      const chassis = String(b.chassis ?? ''), phone = typeof b.phone === 'string' ? b.phone : null;
      const who = phone != null ? `rider-start-phone:${phone.replace(/\D/g, '').slice(-10)}` : `rider-start-chassis:${chassis.toUpperCase()}`;
      for (const id of [`rider-start-ip:${ip}`, who]) {
        const rl = await checkRateLimit(id, { maxRequests: 6, windowSeconds: 3600 });
        if (!rl.allowed) return rateLimitResponse(rl);
      }
      return json(await (phone != null ? startRiderSignInByPhone(phone) : startRiderSignIn(chassis)));
    }
    if (path[0] === 'auth' && path[1] === 'verify') {
      const rl = await checkRateLimit(`rider-verify-ip:${ip}`, { maxRequests: 20, windowSeconds: 3600 });
      if (!rl.allowed) return rateLimitResponse(rl);
      const r = await verifyRiderSignIn(String(b.requestId ?? ''), String(b.code ?? ''));
      return json({ token: r.token, bike: await riderBike(r.userId, r.bikeUnitId), lockedOut: await riderPaymentLock(r.userId) });
    }

    // ---- signed-in ----
    const rider = await riderFromToken(req.headers.get('authorization'));
    if (!rider) return fail(401, 'Please sign in again.', 'unauthorised');
    const locked = await lockedOut(rider.userId, path);
    if (locked) return locked;

    if (path[0] === 'auth' && path[1] === 'sign-out') {
      await signOutRider(rider.sessionId);
      return json({ ok: true });
    }
    if (path[0] === 'swaps' && !path[1]) {
      const key = req.headers.get('idempotency-key');
      if (!key) return fail(400, 'Missing Idempotency-Key');
      const rl = await checkRateLimit(`rider-swap:${rider.userId}`, { maxRequests: 20, windowSeconds: 600 });
      if (!rl.allowed) return fail(429, 'That’s a lot of tries. Wait a few minutes, or call DandoEv.', 'rate_limited');
      const v = await startSwap({
        userId: rider.userId,
        bikeUnitId: rider.bikeUnitId,
        stationId: typeof b.stationId === 'string' ? b.stationId : undefined,
        doorCode: typeof b.doorCode === 'string' ? b.doorCode : undefined,
        idempotencyKey: key,
      });
      return json(v);
    }
    if (path[0] === 'commands' && !path[1]) {
      const rl = await checkRateLimit(`rider-command:${rider.userId}`, { maxRequests: 40, windowSeconds: 600 });
      if (!rl.allowed) return fail(429, 'That’s a lot of requests to the bike. Wait a few minutes, or call DandoEv.', 'rate_limited');
      return json(await requestRiderCommand(rider.userId, rider.bikeUnitId, b));
    }
    if (path[0] === 'security') {
      if (path[1] === 'auto-lock') await setAutoLock(rider.userId, rider.bikeUnitId, b.minutes);
      else if (path[1] === 'stolen') await reportStolen(rider.userId, rider.bikeUnitId, b.note);
      else if (path[1] === 'alarms' && path[3] === 'dismiss') await dismissAlarm(rider.userId, rider.bikeUnitId, path[2]);
      else return fail(404, 'Not found');
      return json(await riderSecurity(rider.userId, rider.bikeUnitId));
    }
    if (path[0] === 'service' && (path[1] === 'book' || path[1] === 'check')) {
      const rl = await checkRateLimit(`rider-service:${rider.userId}`, { maxRequests: 20, windowSeconds: 3600 });
      if (!rl.allowed) return fail(429, 'Please wait a little before trying again.', 'rate_limited');
      await (path[1] === 'book' ? bookService : saveCheck)(rider.userId, rider.bikeUnitId, b);
      return json(await riderService(rider.userId, rider.bikeUnitId));
    }
    if (path[0] === 'faults' && !path[1]) {
      const key = req.headers.get('idempotency-key');
      if (!key) return fail(400, 'Missing Idempotency-Key');
      const rl = await checkRateLimit(`rider-fault:${rider.userId}`, { maxRequests: 10, windowSeconds: 3600 });
      if (!rl.allowed) return fail(429, 'You’ve sent a lot of reports this hour. Call DandoEv if it’s urgent.', 'rate_limited');
      return json(await reportFault(rider.userId, rider.bikeUnitId, key, b));
    }
    if (path[0] === 'plan' && path[1] === 'pay') {
      const rl = await checkRateLimit(`rider-plan-pay:${rider.userId}`, { maxRequests: 20, windowSeconds: 3600 });
      if (!rl.allowed) return fail(429, 'Please wait a little before trying again.', 'rate_limited');
      return json(await payPlan(rider.userId, rider.bikeUnitId, b));
    }
    if (path[0] === 'emergency') {
      if (path[1] === 'safe') return json(await sayImOk(rider.userId));
      if (path[1] === 'contact') {
        const rl = await checkRateLimit(`rider-contact:${rider.userId}`, { maxRequests: 10, windowSeconds: 3600 });
        if (!rl.allowed) return fail(429, 'Please wait a little before changing this again.', 'rate_limited');
        await saveContact(rider.userId, b);
        return json(await riderEmergency(rider.userId));
      }
      if (path[1]) return fail(404, 'Not found');
      const rl = await checkRateLimit(`rider-emergency:${rider.userId}`, { maxRequests: 10, windowSeconds: 3600 });
      if (!rl.allowed) return fail(429, 'We already have your request. Call 112 or DandoEv now.', 'rate_limited');
      return json(await askForHelp(rider.userId, rider.bikeUnitId, b));
    }
    if (path[0] === 'alerts' && path[1] === 'read') {
      await markAlertsRead(rider.userId);
      return json({ ok: true });
    }
    if (path[0] === 'push-token') {
      try {
        await saveRiderPushToken(rider.sessionId, b.token, b.platform);
      } catch (e) {
        return fail(400, (e as Error).message);
      }
      return json({ ok: true });
    }
    if (path[0] === 'account' && path[1] === 'deletion-request') {
      const r = await requestDeletion(rider.userId, b.reason, 'rider_app', { ip, userAgent: req.headers.get('user-agent') });
      if (!r) return fail(404, 'Account not found. Please call DandoEv support.');
      return json({ message: r.message, request: r.request, reviewDays: r.reviewDays }, r.created ? 201 : 200);
    }
    if (path[0] === 'hazards') {
      const s = await getOpsSettings();
      const rl = await checkRateLimit(`rider-hazard:${rider.userId}`, { maxRequests: s.road.reportsPerHour, windowSeconds: 3600 });
      if (!rl.allowed) return fail(429, "You've sent a lot of reports this hour. Thanks: our team is on them.", 'rate_limited');
      try {
        return json(await createHazard(rider.userId, b as never));
      } catch (e) {
        return fail(400, (e as Error).message);
      }
    }
    return fail(404, 'Not found');
  } catch (e) {
    if (e instanceof RiderAuthError || e instanceof SwapError || e instanceof RiderControlError) return fail(e.status, e.message, e.code);
    logger.error({ error: (e as Error).message, path }, 'Rider API POST failed');
    return fail(500, 'Something went wrong. Please try again.');
  }
}


export async function DELETE(req: NextRequest, ctx: Ctx) {
  const path = (await ctx.params).path;
  const rider = await riderFromToken(req.headers.get('authorization'));
  if (!rider) return fail(401, 'Please sign in again.', 'unauthorised');
  try {
    const locked = await lockedOut(rider.userId, path);
    if (locked) return locked;
    if (path[0] === 'account' && path[1] === 'deletion-request') {
      if (!(await cancelDeletion(rider.userId, 'rider_app', { ip: getClientIp(req) }))) return fail(404, 'You have no pending deletion request.');
      return json({ message: 'Your deletion request has been cancelled.' });
    }
    if (path[0] === 'emergency' && path[1] === 'contact') {
      await removeContact(rider.userId);
      return json(await riderEmergency(rider.userId));
    }
    if (path[0] === 'service' && path[1] === 'book') {
      await cancelService(rider.userId, rider.bikeUnitId);
      return json(await riderService(rider.userId, rider.bikeUnitId));
    }
    return fail(404, 'Not found');
  } catch (e) {
    if (e instanceof RiderControlError) return fail(e.status, e.message, e.code);
    logger.error({ error: (e as Error).message, path }, 'Rider API DELETE failed');
    return fail(500, 'Something went wrong. Please try again.');
  }
}
