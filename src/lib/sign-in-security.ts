// ============================================================
// Sign-in Security — approximate location from IP + unusual sign-in flags
//
// Location is resolved, in order, from:
//   1. Geo headers added by the hosting edge (Cloudflare, Vercel) — free, no extra call.
//   2. ipinfo.io, only when IPINFO_TOKEN is set (the IP address is sent to ipinfo).
// Otherwise only the IP address is stored. No device permission is involved.
// ============================================================
import type { NextRequest } from 'next/server';
import prisma from './prisma';
import logger from './logger';
import { getClientIp } from './api-handler';
import { getSetting } from './integration-settings';

/** DandoEv operates in Nigeria; sign-ins from elsewhere are flagged for review. */
const HOME_COUNTRY = 'NG';

interface GeoResult {
  city: string | null;
  region: string | null;
  country: string | null;
}

function headerValue(req: NextRequest, name: string): string | null {
  const v = req.headers.get(name);
  if (!v) return null;
  try {
    return decodeURIComponent(v).trim() || null;
  } catch {
    return v.trim() || null;
  }
}

function isPrivateIp(ip: string): boolean {
  return (
    ip === 'unknown' ||
    ip === '::1' ||
    ip.startsWith('127.') ||
    ip.startsWith('10.') ||
    ip.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(ip) ||
    ip.startsWith('fc') ||
    ip.startsWith('fd')
  );
}

async function lookupIp(req: NextRequest, ip: string): Promise<GeoResult> {
  // 1. Edge-provided headers
  const country = headerValue(req, 'x-vercel-ip-country') || headerValue(req, 'cf-ipcountry');
  if (country && country !== 'XX') {
    return {
      country: country.toUpperCase(),
      city: headerValue(req, 'x-vercel-ip-city') || headerValue(req, 'cf-ipcity'),
      region: headerValue(req, 'x-vercel-ip-country-region') || headerValue(req, 'cf-region'),
    };
  }

  // 2. Optional ipinfo.io lookup
  const token = await getSetting('IPINFO_TOKEN');
  if (token && !isPrivateIp(ip)) {
    try {
      const res = await fetch(`https://ipinfo.io/${encodeURIComponent(ip)}?token=${token}`, {
        signal: AbortSignal.timeout(2500),
      });
      if (res.ok) {
        const d = (await res.json()) as { city?: string; region?: string; country?: string };
        return { city: d.city || null, region: d.region || null, country: d.country?.toUpperCase() || null };
      }
    } catch (error: any) {
      logger.warn({ error: error.message }, 'IP location lookup failed');
    }
  }

  return { city: null, region: null, country: null };
}

/**
 * Record a sign-in with its approximate location and flag sign-ins from outside Nigeria.
 * Never throws — security logging must not block a sign-in.
 */
export async function recordSignIn(req: NextRequest, userId: string, channel: 'web' | 'mobile'): Promise<void> {
  try {
    const ip = getClientIp(req);
    const geo = await lookupIp(req, ip);

    // Only sign-ins from outside Nigeria are flagged; a first sign-in from a
    // new foreign country is called out so reviewers can spot account sharing or takeover.
    const reasons: string[] = [];
    if (geo.country && geo.country !== HOME_COUNTRY) {
      const seenBefore = await prisma.signInEvent.count({ where: { userId, country: geo.country } });
      reasons.push(
        seenBefore === 0
          ? `First sign-in from ${geo.country} (outside Nigeria)`
          : `Sign-in from outside Nigeria (${geo.country})`
      );
    }

    await prisma.signInEvent.create({
      data: {
        userId,
        channel,
        ipAddress: ip === 'unknown' ? null : ip,
        userAgent: req.headers.get('user-agent')?.slice(0, 500) || null,
        city: geo.city,
        region: geo.region,
        country: geo.country,
        flagged: reasons.length > 0,
        flagReason: reasons.length > 0 ? reasons.join('; ') : null,
      },
    });

    if (reasons.length > 0) {
      logger.warn({ userId, channel, country: geo.country, reasons }, 'Unusual sign-in flagged');
    }
  } catch (error: any) {
    logger.error({ userId, error: error.message }, 'Failed to record sign-in');
  }
}
