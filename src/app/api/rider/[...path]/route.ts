// ============================================================
// DandoEv Rider app API (/api/rider/*). Contract: rider-app/lib/core/network/mock_backend.dart
//
//   POST /auth/start      { chassis }              → { requestId, maskedPhone }
//   POST /auth/verify     { requestId, code }      → { token, bike }
//   POST /auth/sign-out
//   GET  /bike
//   GET  /stations        GET /stations/:id
//   POST /swaps           { stationId?, doorCode } (Idempotency-Key header)
//   GET  /swaps/:id
//   GET  /trips
//   GET  /alerts          POST /alerts/read
//   POST /hazards         { type, lat, lng, note, hasPhoto }
//   POST /push-token      { token, platform: fcm | apns | apns-sandbox }  (this phone's push token)
//   GET|POST|DELETE /account/deletion-request   (same queue as the DandoEv app: Admin → Account Deletions)
//   /wallet/* and /banks: the rider's DandoEv wallet (fund, withdraw, history); see lib/ops/rider-wallet.ts
//
// Riders get read-only views and swaps. No endpoint here can lock, unlock or
// configure a bike (BRD BIKE-02), or reveal battery serials or custody (BAT-07).
// ============================================================
import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import logger from '@/lib/logger';
import { RiderAuthError, riderFromToken, signOutRider, startRiderSignIn, verifyRiderSignIn } from '@/lib/ops/rider-auth';
import { createHazard, markAlertsRead, riderAlerts, riderBike, riderStation, riderStations, riderTrips } from '@/lib/ops/rider-views';
import { startSwap, swapView, SwapError } from '@/lib/ops/swap-engine';
import { getOpsSettings } from '@/lib/ops/settings';
import { cancelDeletion, deletionStatus, requestDeletion } from '@/lib/account-deletion-requests';
import { saveRiderPushToken } from '@/lib/ops/rider-push';
import { riderWallet } from '@/lib/ops/rider-wallet';

type Ctx = { params: Promise<{ path: string[] }> };

const json = (data: unknown, status = 200) => NextResponse.json(data, { status });
const fail = (status: number, error: string, code?: string) => json({ error, code }, status);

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
    const wallet = await riderWallet(req, 'GET', path, rider.userId);
    if (wallet) return wallet;
    switch (path[0]) {
      case 'bike':
        return json(await riderBike(rider.userId, rider.bikeUnitId));
      case 'stations': {
        if (path[1]) {
          const s = await riderStation(rider.bikeUnitId, path[1]);
          return s ? json(s) : fail(404, 'Station not found');
        }
        return json(await riderStations(rider.bikeUnitId));
      }
      case 'swaps': {
        const v = path[1] ? await swapView(path[1], rider.userId) : null;
        return v ? json(v) : fail(404, 'Swap not found');
      }
      case 'trips':
        return json(await riderTrips(rider.userId, rider.bikeUnitId));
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
      return (await riderWallet(req, 'POST', path, rider.userId)) ?? fail(404, 'Not found');
    } catch (e) {
      logger.error({ error: (e as Error).message, path }, 'Rider wallet POST failed');
      return fail(500, 'Something went wrong. Please try again.');
    }
  }
  const b = await body(req);
  const ip = getClientIp(req);

  try {
    // ---- sign-in (no session yet) ----
    if (path[0] === 'auth' && path[1] === 'start') {
      const chassis = String(b.chassis ?? '');
      for (const id of [`rider-start-ip:${ip}`, `rider-start-chassis:${chassis.toUpperCase()}`]) {
        const rl = await checkRateLimit(id, { maxRequests: 6, windowSeconds: 3600 });
        if (!rl.allowed) return rateLimitResponse(rl);
      }
      return json(await startRiderSignIn(chassis));
    }
    if (path[0] === 'auth' && path[1] === 'verify') {
      const rl = await checkRateLimit(`rider-verify-ip:${ip}`, { maxRequests: 20, windowSeconds: 3600 });
      if (!rl.allowed) return rateLimitResponse(rl);
      const r = await verifyRiderSignIn(String(b.requestId ?? ''), String(b.code ?? ''));
      return json({ token: r.token, bike: await riderBike(r.userId, r.bikeUnitId) });
    }

    // ---- signed-in ----
    const rider = await riderFromToken(req.headers.get('authorization'));
    if (!rider) return fail(401, 'Please sign in again.', 'unauthorised');

    if (path[0] === 'auth' && path[1] === 'sign-out') {
      await signOutRider(rider.sessionId);
      return json({ ok: true });
    }
    if (path[0] === 'swaps' && !path[1]) {
      const key = req.headers.get('idempotency-key');
      if (!key) return fail(400, 'Missing Idempotency-Key');
      const v = await startSwap({
        userId: rider.userId,
        bikeUnitId: rider.bikeUnitId,
        stationId: typeof b.stationId === 'string' ? b.stationId : undefined,
        doorCode: String(b.doorCode ?? ''),
        idempotencyKey: key,
      });
      return json(v);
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
    if (e instanceof RiderAuthError || e instanceof SwapError) return fail(e.status, e.message, e.code);
    logger.error({ error: (e as Error).message, path }, 'Rider API POST failed');
    return fail(500, 'Something went wrong. Please try again.');
  }
}


export async function DELETE(req: NextRequest, ctx: Ctx) {
  const path = (await ctx.params).path;
  const rider = await riderFromToken(req.headers.get('authorization'));
  if (!rider) return fail(401, 'Please sign in again.', 'unauthorised');
  try {
    if (path[0] === 'account' && path[1] === 'deletion-request') {
      if (!(await cancelDeletion(rider.userId, 'rider_app', { ip: getClientIp(req) }))) return fail(404, 'You have no pending deletion request.');
      return json({ message: 'Your deletion request has been cancelled.' });
    }
    return fail(404, 'Not found');
  } catch (e) {
    logger.error({ error: (e as Error).message, path }, 'Rider API DELETE failed');
    return fail(500, 'Something went wrong. Please try again.');
  }
}
