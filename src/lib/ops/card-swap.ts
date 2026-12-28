// ============================================================
// A rider taps their DandoEv NFC card on a swap cabinet: the cabinet tells Yunku, Yunku tells
// us, and we start the swap for the bike that card belongs to. It is the same card that
// unlocks the bike (omni.ts, C0), added by staff in Operations → Bikes.
// ============================================================
import prisma from '../prisma';
import logger from '../logger';
import { currentRiderOf, openIncident } from './common';
import { cardNumber } from './omni';
import { alertRider } from './rider-push';
import { startSwap, SwapError } from './swap-engine';

/**
 * The ways one card can be written: the bike sends hex, padded to 16; card readers also send
 * the same number in decimal, or with its bytes in the opposite order.
 */
export function cardForms(raw: string): string[] {
  const given = raw.trim().replace(/[\s:-]/g, '');
  const forms = new Set<string>();
  const add = (hex: string) => {
    const n = cardNumber(hex);
    if (!n) return;
    forms.add(n);
    const short = n.replace(/^(00)+/, '');
    if (short.length >= 8) forms.add(short.match(/../g)!.reverse().join('').padStart(16, '0'));
  };
  if (/^[0-9A-Fa-f]{8,16}$/.test(given)) add(given);
  if (/^\d{8,20}$/.test(given)) {
    const hex = BigInt(given).toString(16);
    add(hex.padStart(Math.max(8, hex.length + (hex.length % 2)), '0'));
  }
  return [...forms];
}

/** Yunku's time on the tap: seconds, milliseconds or a China-time string. Null if unreadable. */
export function tapTime(raw: string): number | null {
  const v = raw.trim();
  if (/^\d{10}$/.test(v)) return Number(v) * 1000;
  if (/^\d{13}$/.test(v)) return Number(v);
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(v)) return Date.parse(`${v.replace(' ', 'T')}+08:00`);
  return null;
}

const recent = new Map<string, number>(); // cabinet + card → last tap, so holding a card on the reader counts once

export async function onCardTap(f: { deviceNum?: string; cardNum?: string; timestamp?: string }): Promise<'started' | 'refused' | 'ignored'> {
  const code = (f.deviceNum ?? '').trim(), raw = (f.cardNum ?? '').trim();
  if (!code || !raw) return 'ignored';
  const now = Date.now(), at = tapTime(f.timestamp ?? '');
  // An old tap, sent again after an outage, must not open doors with nobody there.
  if (at != null && Math.abs(now - at) > 2 * 60_000) { logger.warn({ code, at }, 'Old card tap ignored'); return 'ignored'; }
  const key = `${code}:${raw}`;
  if (now - (recent.get(key) ?? 0) < 10_000) return 'ignored';
  if (recent.size > 500) recent.clear();
  recent.set(key, now);

  const cabinet = await prisma.opsCabinet.findUnique({ where: { code } });
  if (!cabinet) { logger.warn({ code }, 'Card tap from an unknown cabinet'); return 'ignored'; }
  const forms = cardForms(raw);
  const cards = await prisma.opsNfcCard.findMany({ where: { number: { in: forms }, active: true } });
  const card = forms.map((x) => cards.find((c) => c.number === x)).find(Boolean);
  if (!card) {
    // Also how staff read a new card's number: tap it, then add it to the bike.
    await openIncident({ severity: 'low', kind: 'unknown_card', title: `Unknown card tapped at ${cabinet.name}`, details: `Card number ${raw}. To give it to a rider, add it to their bike in Bikes.`, assetType: 'cabinet', assetId: cabinet.id });
    return 'refused';
  }
  await prisma.opsNfcCard.update({ where: { id: card.id }, data: { lastUsedAt: new Date() } });
  const [rider, device] = await Promise.all([currentRiderOf(card.bikeUnitId), prisma.opsDevice.findUnique({ where: { bikeUnitId: card.bikeUnitId }, select: { staffHold: true, lostAt: true } })]);
  if (!rider) { logger.warn({ card: card.id }, 'Card tapped for a bike with no rider'); return 'refused'; }
  const refuse = async (body: string, action?: string) => {
    await alertRider({ userId: rider.userId, kind: 'swap', title: `Card tapped at ${cabinet.name}`, body, action });
    return 'refused' as const;
  };
  if (device?.lostAt) {
    await openIncident({ severity: 'high', kind: 'stolen_card_used', title: `Card of a stolen bike tapped at ${cabinet.name}`, details: `Card ending ${card.number.slice(-4)} (${card.label}).`, assetType: 'bike', assetId: card.bikeUnitId });
    return refuse('This bike is reported stolen, so its card can’t start a swap. Call DandoEv.', 'call_support');
  }
  if (device?.staffHold) return refuse('DandoEv has locked this bike, so its card can’t start a swap. Call DandoEv.', 'call_support');
  try {
    const swap = await startSwap({ userId: rider.userId, bikeUnitId: card.bikeUnitId, stationId: cabinet.id, idempotencyKey: `card:${cabinet.id}:${card.id}:${at ?? now}`, via: 'card' });
    if (!swap || swap.status === 'failed') return 'refused'; // the swap engine has told them why
    await alertRider({
      userId: rider.userId, kind: 'swap', title: `Swap started at ${cabinet.name}`, action: `open_station:${cabinet.id}`,
      body: swap.returnDoor ? `Put your battery in door ${swap.returnDoor} and close it. Your charged one comes from door ${swap.collectDoor || '—'}.` : 'Put your battery in the open door and close it.',
    });
    return 'started';
  } catch (e) {
    if (e instanceof SwapError) return e.code === 'swap_in_progress' ? 'ignored' : refuse(e.message, `open_station:${cabinet.id}`);
    throw e;
  }
}
