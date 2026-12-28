// ============================================================
// Battery swaps (BRD SWAP-03–06), following the cabinet in the supplier video:
//
//   start          rider scans an empty door → checks → open it        → return_door_open
//   door closed with a pack inside → identify the pack                 → checking_battery
//   reserve a ready pack → open its door                               → collect_door_open
//   door closed and empty → charge the wallet once, move custody       → complete
//
// Every step needs cabinet evidence (door / slot reports from the gateway). A step that
// waits too long fails without charging the rider and opens an incident for staff.
//
// Yunku cabinets run the same steps themselves: we ask for a swap once, they pick both doors,
// and we follow what they report (callbacks, or asking every few seconds). Same screens, same
// single charge at the end. Tapping an NFC card on one starts the swap without the app.
//
// Cabinets marked `simulated` are driven by the built-in simulator, for testing the whole
// flow without hardware.
// ============================================================
import crypto from 'crypto';
import type { OpsSwap, Prisma } from '@prisma/client';
import prisma from '../prisma';
import logger from '../logger';
import { ensureWallet } from '../wallet';
import { postLedgerEntries } from '../ledger';
import { connectionOf, distanceM, isOpenNow, nextSwapNumber, openIncident } from './common';
import { getOpsSettings, priceFor } from './settings';
import { alertRider } from './rider-push';
import { publicUrl } from './urls';
import { callbackToken, swapOutcome, swapReport, yunkuCall, yunkuConfig, YunkuError, yunkuTime, yunkuUser, type SwapReport } from './yunku';
import { batteryType, doorsOf, pairRiderBattery, refreshCabinet } from './yunku-cabinets';

export class SwapError extends Error {
  constructor(message: string, public status: number, public code: string) {
    super(message);
  }
}

/** Steps in order; a late report never moves a swap back. */
const ACTIVE = ['checking_door', 'return_door_open', 'checking_battery', 'collect_door_open'];

/** "DANDOEV-DOOR:CAB-001:05" (the QR on each door) or "door:05" typed in the app. */
export function parseDoorCode(code: string): { cabinetCode?: string; door: number } | null {
  const c = code.trim();
  const qr = /^DANDOEV-DOOR:([A-Za-z0-9_-]+):(\d{1,2})$/i.exec(c);
  if (qr) return { cabinetCode: qr[1], door: Number(qr[2]) };
  const typed = /^door:(\d{1,2})$/i.exec(c);
  return typed ? { door: Number(typed[1]) } : null;
}

/** The code on a cabinet, for finding its station: ours, a door's, or Yunku's own (a link with the device code in it). */
export async function cabinetFromCode(raw: string) {
  const code = raw.trim();
  if (!code || code.length > 500) return null;
  const ours = /^DANDOEV-(?:DOOR|STATION):([A-Za-z0-9_-]+)/i.exec(code)?.[1];
  let words = [code];
  try { words = decodeURIComponent(code).split(/[^A-Za-z0-9_-]+/); } catch { /* not a link */ }
  const candidates = ours ? [ours] : [...new Set([code, ...words])].filter((w) => w.length >= 4).slice(0, 40);
  if (!candidates.length) return null;
  return prisma.opsCabinet.findFirst({ where: { OR: candidates.map((c) => ({ code: { equals: c, mode: 'insensitive' as const } })) } });
}

const TOO_FAR_M = 1000;

async function readyDoor(cabinetId: string, excludeDoor: number) {
  const s = await getOpsSettings();
  const doors = await prisma.opsCabinetDoor.findMany({ where: { cabinetId, outOfService: false, state: { not: 3 }, batterySerial: { not: null }, number: { not: excludeDoor } } });
  const packs = await prisma.opsBattery.findMany({ where: { serial: { in: doors.map((d) => d.batterySerial!) } } });
  const ok = packs
    .filter((p) => !['quarantined', 'repair', 'retired', 'missing', 'unknown'].includes(p.status) && (p.soc ?? 0) >= s.battery.readyMinSoc
      && (p.tempCell == null || p.tempCell <= s.battery.readyMaxTempC) && (p.soh == null || p.soh >= s.battery.readyMinSoh))
    .sort((a, b) => (b.soc ?? 0) - (a.soc ?? 0));
  const best = ok[0];
  return best ? { door: doors.find((d) => d.batterySerial === best.serial)!.number, pack: best } : null;
}

async function queueOpen(cabinetId: string, door: number, purpose: string, swapId: string) {
  await prisma.opsCabinetCommand.create({ data: { cabinetId, door, purpose, swapId, requestedBy: 'swap', reason: `Swap ${purpose}` } });
}

/**
 * Starts a swap at a station (`stationId`) or at the cabinet whose code was scanned (`doorCode`).
 * With no door named, an empty one is picked. `via: 'card'`: an NFC card tapped on the cabinet.
 */
export async function startSwap(input: { userId: string; bikeUnitId: string; stationId?: string; doorCode?: string; idempotencyKey: string; via?: 'app' | 'card' }) {
  const key = `${input.userId}:${input.idempotencyKey}`;
  const existing = await prisma.opsSwap.findUnique({ where: { idempotencyKey: key } });
  if (existing) return swapView(existing.id, input.userId);

  const code = input.doorCode?.trim();
  const parsed = code ? parseDoorCode(code) : null;
  const scanned = code && !/^door:/i.test(code) ? await cabinetFromCode(code) : null;
  if (code && !parsed && !scanned) throw new SwapError("That isn't a DandoEv cabinet code. Scan the code on the cabinet.", 400, 'bad_code');
  const cabinet = scanned ?? (input.stationId && !parsed?.cabinetCode ? await prisma.opsCabinet.findUnique({ where: { id: input.stationId } }) : null);
  if (!cabinet) throw new SwapError("We don't recognise that cabinet.", 404, 'unknown_cabinet');
  if (scanned && input.stationId && scanned.id !== input.stationId) throw new SwapError(`That code is for ${scanned.name}. Open that station to swap there.`, 409, 'other_station');
  if (!cabinet.online || cabinet.maintenance) throw new SwapError("This cabinet can't take swaps right now. Try another station.", 409, 'cabinet_unavailable');
  if (!isOpenNow(cabinet.openFrom, cabinet.openTo)) throw new SwapError('This station is closed now.', 409, 'closed');

  const busy = await prisma.opsSwap.findFirst({ where: { userId: input.userId, status: { in: ACTIVE } } });
  if (busy) throw new SwapError('You already have a swap in progress.', 409, 'swap_in_progress');

  const device = await prisma.opsDevice.findUnique({ where: { bikeUnitId: input.bikeUnitId } });
  // Nothing scanned or tapped: doors must not open for someone across town.
  if (!code && input.via !== 'card' && device?.lat != null && device.lng != null && connectionOf(device.fixAt) === 'live') {
    const away = distanceM(device.lat, device.lng, cabinet.lat, cabinet.lng);
    if (away > TOO_FAR_M) throw new SwapError(`Your bike is ${(away / 1000).toFixed(1)} km from this station. If you're at the cabinet, scan the code on it.`, 409, 'too_far');
  }

  const yunku = cabinet.provider === 'yunku' && !cabinet.simulated;
  if (yunku) {
    // The doors as they are this second, not as they were at the last minute's check.
    await refreshCabinet(cabinet.code).catch((e) => logger.warn({ cabinet: cabinet.code, e: (e as Error).message }, 'Yunku refresh failed'));
    if (!(await prisma.opsCabinet.findUnique({ where: { id: cabinet.id }, select: { online: true } }))?.online) throw new SwapError("This cabinet can't take swaps right now. Try another station.", 409, 'cabinet_unavailable');
  }
  const free = parsed && !yunku ? null : await prisma.opsCabinetDoor.findFirst({ where: { cabinetId: cabinet.id, outOfService: false, state: 2, batterySerial: null }, orderBy: { number: 'asc' } });
  if ((!parsed || yunku) && !free) throw new SwapError('Every door here is in use, so there is nowhere to put your battery. Try another station.', 409, 'no_empty_door');
  const doorNumber = free ? free.number : parsed!.door;
  const door = await prisma.opsCabinetDoor.findUnique({ where: { cabinetId_number: { cabinetId: cabinet.id, number: doorNumber } } });
  if (!door || door.outOfService || door.state === 3) throw new SwapError('That door is out of service. Pick another empty door.', 409, 'door_unavailable');
  if (door.batterySerial || door.state !== 2) throw new SwapError('That door has a battery in it. Pick an empty door.', 409, 'door_not_empty');

  if (!(await readyDoor(cabinet.id, doorNumber))) throw new SwapError('No charged batteries here right now. Try another station.', 409, 'none_ready');

  // The price follows the charge returned; check now that the wallet can cover it.
  const settings = await getOpsSettings();
  const estimate = priceFor(device?.chargePercent, settings.pricing.bands);
  if (estimate) {
    const wallet = await ensureWallet(prisma, input.userId);
    if (Number(wallet.mainBalance) < estimate) {
      throw new SwapError(`This swap costs ₦${estimate.toLocaleString('en-NG')}. Top up your wallet first.`, 402, 'insufficient_funds');
    }
  }

  // Yunku only takes back the battery it knows this rider has.
  let pack: { serial: string; typeId: number } | null = null;
  if (yunku) {
    const p = await packOnBike(input.bikeUnitId);
    const typeId = p ? p.providerTypeId ?? (await batteryType(p.serial).catch(() => null))?.id : null;
    if (!p || !typeId) {
      await openIncident({ severity: 'medium', kind: 'battery_not_paired', title: p ? `Battery ${p.serial} isn't registered with Yunku` : 'Rider has no battery on record', details: `A swap at ${cabinet.name} was refused. ${p ? 'Register it in Stations → Yunku.' : 'Add the battery on this bike in Bikes.'}`, assetType: 'bike', assetId: input.bikeUnitId });
      throw new SwapError("We don't have the battery on your bike on record yet, so the cabinet can't take it. Call DandoEv and we'll add it.", 409, 'battery_unknown');
    }
    pack = { serial: p.serial, typeId };
  }

  const swap = await prisma.opsSwap.create({
    data: {
      number: await nextSwapNumber(), userId: input.userId, bikeUnitId: input.bikeUnitId, cabinetId: cabinet.id,
      idempotencyKey: key, status: 'checking_door', returnDoor: yunku ? 0 : doorNumber, via: input.via ?? 'app', returnedSerial: pack?.serial,
    },
  });
  if (pack) await askYunku(swap, cabinet.code, pack);
  else await queueOpen(cabinet.id, doorNumber, 'swap_return', swap.id);
  logger.info({ swap: swap.number, cabinet: cabinet.code, door: yunku ? null : doorNumber, via: swap.via }, 'Swap started');
  return swapView(swap.id, input.userId);
}

/** The gateway (or simulator) reports a door command finished. */
export async function onCabinetCommandResult(commandId: string, ok: boolean, result?: string) {
  const cmd = await prisma.opsCabinetCommand.update({ where: { id: commandId }, data: { status: ok ? 'done' : 'failed', result, finishedAt: new Date() } });
  if (!cmd.swapId) return;
  const swap = await prisma.opsSwap.findUnique({ where: { id: cmd.swapId } });
  if (!swap) return;
  if (!ok) return failSwap(swap.id, "The door didn't open. You haven't been charged.", cmd.purpose === 'swap_collect');
  if (cmd.purpose === 'swap_return' && swap.status === 'checking_door') {
    await prisma.opsSwap.update({ where: { id: swap.id }, data: { status: 'return_door_open', stepAt: new Date() } });
  }
  if (cmd.purpose === 'swap_collect' && swap.status === 'checking_battery') {
    await prisma.opsSwap.update({ where: { id: swap.id }, data: { status: 'collect_door_open', stepAt: new Date() } });
  }
}

/**
 * The gateway reports a door's state. Moves any swap waiting on that door:
 * return door closed with a pack → identify it and open a charged one;
 * collect door closed and empty → complete.
 */
export async function onDoorReport(cabinetId: string, door: number, report: { open: boolean; batterySerial: string | null }) {
  const swaps = await prisma.opsSwap.findMany({ where: { cabinetId, status: { in: ['return_door_open', 'collect_door_open'] }, OR: [{ returnDoor: door }, { collectDoor: door }] } });
  for (const swap of swaps) {
    if (swap.status === 'return_door_open' && swap.returnDoor === door && !report.open && report.batterySerial) {
      await onReturned(swap.id, report.batterySerial);
    } else if (swap.status === 'collect_door_open' && swap.collectDoor === door && !report.open && !report.batterySerial) {
      await completeSwap(swap.id);
    }
  }
}

async function onReturned(swapId: string, serial: string) {
  const swap = await prisma.opsSwap.update({ where: { id: swapId }, data: { status: 'checking_battery', returnedSerial: serial, stepAt: new Date() } });
  const pack = await prisma.opsBattery.findUnique({ where: { serial } });
  if (!pack || pack.status === 'retired' || pack.status === 'unknown') {
    await openIncident({ severity: 'high', kind: 'swap_incomplete', title: `Unknown battery returned in swap ${swap.number}`, details: `Serial ${serial} at door ${swap.returnDoor}. No charged battery was released.`, assetType: 'swap', assetId: swap.id });
    return failSwap(swapId, "That battery isn't a DandoEv battery, so we couldn't release a new one. Call DandoEv.", false);
  }
  const next = await readyDoor(swap.cabinetId, swap.returnDoor);
  if (!next) {
    await openIncident({ severity: 'high', kind: 'swap_incomplete', title: `No charged pack for swap ${swap.number}`, details: 'Battery returned, none ready to release.', assetType: 'swap', assetId: swap.id });
    return failSwap(swapId, "There's no charged battery left to release. Call DandoEv and we'll sort it out.", false);
  }
  await prisma.opsSwap.update({ where: { id: swapId }, data: { returnedSoc: pack.soc, collectDoor: next.door, issuedSerial: next.pack.serial, issuedSoc: next.pack.soc } });
  await queueOpen(swap.cabinetId, next.door, 'swap_collect', swapId);
}

/** Custody: returned pack into the cabinet, new pack onto the bike (BAT-02). */
async function moveCustody(tx: Prisma.TransactionClient, swap: OpsSwap & { cabinet: { code: string } }) {
  if (swap.returnedSerial) {
    await tx.opsBattery.update({ where: { serial: swap.returnedSerial }, data: { status: 'charging', bikeUnitId: null, cabinetId: swap.cabinetId, door: swap.returnDoor } });
    const p = await tx.opsBattery.findUnique({ where: { serial: swap.returnedSerial } });
    if (p) await tx.opsBatteryEvent.create({ data: { batteryId: p.id, kind: 'returned', fromPlace: `bike:${swap.bikeUnitId}`, toPlace: `${swap.cabinet.code}#${swap.returnDoor}`, source: 'swap', details: swap.number } });
  }
  if (swap.issuedSerial) {
    await tx.opsBattery.update({ where: { serial: swap.issuedSerial }, data: { status: 'in_bike', bikeUnitId: swap.bikeUnitId, cabinetId: null, door: null } });
    const p = await tx.opsBattery.findUnique({ where: { serial: swap.issuedSerial } });
    if (p) await tx.opsBatteryEvent.create({ data: { batteryId: p.id, kind: 'issued', fromPlace: `${swap.cabinet.code}#${swap.collectDoor}`, toPlace: `bike:${swap.bikeUnitId}`, source: 'swap', details: swap.number } });
  }
}

async function completeSwap(swapId: string) {
  const settings = await getOpsSettings();
  const swap = await prisma.opsSwap.findUnique({ where: { id: swapId }, include: { cabinet: true } });
  if (!swap || swap.status !== 'collect_door_open') return;
  const won = { id: swapId, status: 'collect_door_open' }; // two reports at once must not charge twice
  const price = priceFor(swap.returnedSoc, settings.pricing.bands);

  let paymentStatus = 'not_charged';
  let ledgerGroupId: string | null = null;
  try {
    await prisma.$transaction(async (tx) => {
      if (!(await tx.opsSwap.updateMany({ where: won, data: { status: 'complete', completedAt: new Date() } })).count) throw new Error('already_done');
      if (price && price > 0) {
        const wallet = await ensureWallet(tx, swap.userId);
        const paid = await tx.wallet.updateMany({ where: { id: wallet.id, mainBalance: { gte: price } }, data: { mainBalance: { decrement: price } } });
        if (!paid.count) throw new Error('insufficient');
        ledgerGroupId = crypto.randomUUID();
        await postLedgerEntries(tx, [
          { account: `wallet_main:${swap.userId}`, debit: price, credit: 0, reference: swap.number, details: `Battery swap at ${swap.cabinet.name}` },
          { account: 'platform_revenue:battery_swap', debit: 0, credit: price, reference: swap.number, details: `Battery swap at ${swap.cabinet.name}` },
        ], ledgerGroupId);
        paymentStatus = 'paid';
      }
      await moveCustody(tx, swap);
      await tx.opsSwap.update({ where: { id: swapId }, data: { price: price ?? 0, charged: paymentStatus === 'paid', paymentStatus, ledgerGroupId } });
    });
  } catch (e) {
    if ((e as Error).message === 'already_done') return;
    if ((e as Error).message !== 'insufficient') throw e;
    // The rider already has the battery: complete it, and record what is owed.
    const done = await prisma.$transaction(async (tx) => {
      const r = await tx.opsSwap.updateMany({ where: won, data: { status: 'complete', completedAt: new Date(), price: price ?? 0, paymentStatus: 'failed' } });
      if (r.count) await moveCustody(tx, swap);
      return r.count > 0;
    });
    if (!done) return;
    await openIncident({ severity: 'medium', kind: 'payment_failed', title: `Swap ${swap.number}: payment failed`, details: `₦${price} owed; wallet too low at completion.`, assetType: 'swap', assetId: swapId });
    paymentStatus = 'failed';
  }
  if (!price) {
    await openIncident({ severity: 'low', kind: 'price_not_set', title: `Swap ${swap.number} not charged`, details: `No price set for a battery returned at ${swap.returnedSoc ?? '?'}%. Set it in Operations → Settings.`, assetType: 'swap', assetId: swapId });
  }
  await alertRider({
    userId: swap.userId, kind: 'swap', title: 'Swap complete',
    body: `New battery at ${swap.issuedSoc ?? '—'}%.${paymentStatus === 'paid' ? ` ₦${price!.toLocaleString('en-NG')} paid from your wallet.` : ''} Receipt ${swap.number}.`,
  });
}

async function failSwap(swapId: string, reason: string, afterRelease: boolean) {
  const r = await prisma.opsSwap.updateMany({ where: { id: swapId, status: { in: ACTIVE } }, data: { status: 'failed', failureReason: reason, paymentStatus: 'not_charged', completedAt: new Date() } });
  if (!r.count) return; // finished in the meantime
  const swap = await prisma.opsSwap.findUniqueOrThrow({ where: { id: swapId } });
  // Someone watching in the app sees it there; a card tap or a closed app needs telling.
  if (swap.via === 'card' || Date.now() - swap.startedAt.getTime() > 20_000) await alertRider({ userId: swap.userId, kind: 'swap', title: "The swap didn't finish", body: reason });
  if (afterRelease) {
    await openIncident({ severity: 'high', kind: 'swap_incomplete', title: `Swap ${swap.number} didn't finish`, details: reason, assetType: 'swap', assetId: swapId });
  }
}

/** Step timeouts, so nothing waits forever (SWAP-05). */
async function checkTimeout(swapId: string) {
  const s = await getOpsSettings();
  const swap = await prisma.opsSwap.findUnique({ where: { id: swapId } });
  if (!swap || !ACTIVE.includes(swap.status)) return;
  if (Date.now() - swap.stepAt.getTime() < s.swap.stepTimeoutSec * 1000) return;
  const yunku = swap.providerRecordId != null || swap.returnDoor === 0;
  const msg = yunku ? "We've lost touch with the cabinet. If you have the new battery, you're fine: the swap is paid for once the cabinet reports it. If your battery is stuck inside, call DandoEv."
    : swap.status === 'collect_door_open'
    ? "We didn't see the door close. If you have the new battery, you're fine: staff will check. You haven't been charged yet."
    : 'The swap timed out. You haven\'t been charged.';
  await failSwap(swapId, msg, yunku || swap.status === 'collect_door_open' || swap.status === 'checking_battery');
}

// ---- Yunku cabinets ----

/** The battery on a bike. Before its first swap, that is the one it was handed over with (Inventory). */
async function packOnBike(bikeUnitId: string) {
  const p = await prisma.opsBattery.findFirst({ where: { bikeUnitId }, orderBy: { updatedAt: 'desc' } });
  if (p || await prisma.opsSwap.count({ where: { bikeUnitId, status: 'complete' } })) return p;
  const serial = (await prisma.bikeUnit.findUnique({ where: { id: bikeUnitId }, select: { batterySerial: true } }))?.batterySerial?.trim().toUpperCase();
  if (!serial) return null;
  const known = await prisma.opsBattery.findUnique({ where: { serial } });
  if (known?.cabinetId || known?.bikeUnitId || (known && ['quarantined', 'repair', 'retired', 'missing'].includes(known.status))) return null;
  const type = await batteryType(serial).catch(() => null);
  if (!type) return null;
  return prisma.opsBattery.upsert({ where: { serial }, create: { serial, status: 'in_bike', bikeUnitId, providerTypeId: type.id }, update: { status: 'in_bike', bikeUnitId, providerTypeId: type.id } });
}

/** Asks the cabinet for the swap: it opens a door for the old battery and says which holds the new one. */
async function askYunku(swap: OpsSwap, code: string, pack: { serial: string; typeId: number }) {
  try {
    const cfg = await yunkuConfig();
    if (!cfg) throw new YunkuError('No Yunku keys', -1);
    // Nothing has been asked of the cabinet yet, so a lost answer here is a plain failure.
    await pairRiderBattery(swap.userId, pack.serial, pack.typeId).catch((e) => { throw new YunkuError(`Pairing the battery: ${(e as Error).message}`, 0); });
    const notifyUrl = `${publicUrl()}/api/webhooks/yunku/swap/${swap.id}/${callbackToken(cfg.appKey, `swap:${swap.id}`)}`;
    const r = await yunkuCall<Record<string, unknown>>('changeBattery', { ...yunkuUser(swap.userId), deviceCode: code, batterySn: pack.serial, categoryId: pack.typeId, notifyUrl });
    await prisma.opsSwap.update({
      where: { id: swap.id },
      data: {
        providerRecordId: r.recordId == null ? null : String(r.recordId), returnDoor: Number(r.putPort) || 0, collectDoor: Number(r.port) || null,
        issuedSerial: r.batterySn ? String(r.batterySn).trim().toUpperCase() : null,
      },
    });
  } catch (e) {
    const unsure = e instanceof YunkuError && e.unsure;
    logger.error({ swap: swap.number, cabinet: code, e: (e as Error).message, unsure }, 'Yunku swap request failed');
    // No answer: a door may have opened. Keep the swap and look for it in Yunku's records.
    if (unsure) return;
    await openIncident({ severity: 'medium', kind: 'swap_refused', title: `Cabinet refused swap ${swap.number}`, details: (e as Error).message, assetType: 'swap', assetId: swap.id });
    await failSwap(swap.id, "The cabinet couldn't start this swap, and no door was opened. You haven't been charged. Try again, or use another station.", false);
  }
}

/** Forward only: a late or repeated report changes nothing. */
async function moveTo(swapId: string, step: string) {
  await prisma.opsSwap.updateMany({ where: { id: swapId, status: { in: ACTIVE.slice(0, ACTIVE.indexOf(step)) } }, data: { status: step, stepAt: new Date() } });
}

/** Yunku says a step happened: 3 return door opened, 4 closed again, 5 the new battery's door opened. */
export async function onYunkuStep(swapId: string, type: number, r: SwapReport) {
  const step = ({ 3: 'return_door_open', 4: 'checking_battery', 5: 'collect_door_open' } as Record<number, string>)[type];
  await prisma.opsSwap.updateMany({
    where: { id: swapId, status: { in: ACTIVE } },
    data: { ...(r.returnDoor ? { returnDoor: r.returnDoor } : {}), ...(r.collectDoor ? { collectDoor: r.collectDoor } : {}), ...(r.issuedSerial ? { issuedSerial: r.issuedSerial } : {}) },
  });
  if (step) await moveTo(swapId, step);
}

/** The cabinet's final word. A good result counts even after we'd given up waiting: the rider has the battery. */
export async function onYunkuResult(swapId: string, r: SwapReport) {
  if (!r.finishResult) return;
  const swap = await prisma.opsSwap.findUnique({ where: { id: swapId } });
  if (!swap || swap.status === 'complete') return;
  const outcome = swapOutcome(r.finishResult);
  if (!outcome.ok) {
    await prisma.opsSwap.update({ where: { id: swapId }, data: { providerResult: r.finishResult } });
    return failSwap(swapId, outcome.reason, outcome.incident);
  }
  const returned = r.returnedSerial ?? swap.returnedSerial, issued = r.issuedSerial ?? swap.issuedSerial;
  for (const serial of [returned, issued]) if (serial) await prisma.opsBattery.upsert({ where: { serial }, create: { serial, status: 'charging' }, update: {} });
  const [oldPack, newPack, device] = await Promise.all([
    returned ? prisma.opsBattery.findUnique({ where: { serial: returned } }) : null,
    issued ? prisma.opsBattery.findUnique({ where: { serial: issued } }) : null,
    prisma.opsDevice.findUnique({ where: { bikeUnitId: swap.bikeUnitId }, select: { chargePercent: true } }),
  ]);
  const ready = await prisma.opsSwap.updateMany({
    where: { id: swapId, status: { not: 'complete' } },
    data: {
      status: 'collect_door_open', failureReason: null, providerResult: r.finishResult, returnedSerial: returned, issuedSerial: issued,
      returnedSoc: r.returnedSoc ?? device?.chargePercent ?? oldPack?.soc ?? null, issuedSoc: r.issuedSoc ?? newPack?.soc ?? null,
      ...(r.returnDoor ? { returnDoor: r.returnDoor } : {}), ...(r.collectDoor ? { collectDoor: r.collectDoor } : {}),
    },
  });
  if (ready.count) await completeSwap(swapId);
}

const asked = new Map<string, number>();

/** Asks Yunku how a swap is going, at most every 3 s: the callbacks are quicker but may not get through. */
export async function followYunku(swapId: string, everyMs = 3000) {
  if (Date.now() - (asked.get(swapId) ?? 0) < everyMs) return;
  const swap = await prisma.opsSwap.findUnique({ where: { id: swapId }, include: { cabinet: true } });
  if (!swap || swap.cabinet.provider !== 'yunku' || swap.cabinet.simulated || swap.status === 'complete' || swap.providerResult) return;
  if (asked.size > 500) asked.clear();
  asked.set(swapId, Date.now());
  try {
    let id = swap.providerRecordId;
    if (!id) {
      // Still being asked for, or the answer was lost.
      if (Date.now() - swap.startedAt.getTime() < 20_000) return;
      const rows = await yunkuCall<unknown>('changeBatteryRecordList', { ...yunkuUser(swap.userId), beginTime: yunkuTime(new Date(swap.startedAt.getTime() - 5000)), endTime: yunkuTime(new Date(swap.startedAt.getTime() + 120_000)), pageNum: 1, pageSize: 10 });
      const mine = (Array.isArray(rows) ? rows as Record<string, unknown>[] : []).filter((r) => Number(r.type) === 2 && r.id != null);
      const taken = new Set((await prisma.opsSwap.findMany({ where: { providerRecordId: { in: mine.map((r) => String(r.id)) } }, select: { providerRecordId: true } })).map((x) => x.providerRecordId));
      id = mine.map((r) => String(r.id)).find((x) => !taken.has(x)) ?? null;
      if (!id) return;
      await prisma.opsSwap.update({ where: { id: swapId }, data: { providerRecordId: id } });
    }
    const raw = await yunkuCall<Record<string, unknown> | Record<string, unknown>[]>('getChangeBatteryRecord', { id });
    const r = swapReport((Array.isArray(raw) ? raw[0] : raw) ?? {});
    if (r.finishResult) return await onYunkuResult(swapId, r);
    if (!ACTIVE.includes(swap.status)) return;
    if (r.returnDoor || r.collectDoor) await onYunkuStep(swapId, -1, r);
    // No result yet: which door is open tells us the step.
    const doors = await doorsOf(swap.cabinet.code);
    const back = doors.get(r.returnDoor ?? swap.returnDoor), out = doors.get(r.collectDoor ?? swap.collectDoor ?? 0);
    if (out?.open) await moveTo(swapId, 'collect_door_open');
    else if (back?.open) await moveTo(swapId, 'return_door_open');
    else if (swap.status === 'return_door_open' && back?.serial) await moveTo(swapId, 'checking_battery');
  } catch (e) {
    logger.warn({ swap: swap.number, e: (e as Error).message }, 'Yunku swap check failed');
  }
}

/** Swaps we stopped waiting for: keep asking for an hour, once a minute, so a battery taken late is still paid for. */
async function followLate() {
  const late = await prisma.opsSwap.findMany({ where: { status: 'failed', providerRecordId: { not: null }, providerResult: null, startedAt: { gte: new Date(Date.now() - 3600_000) } }, select: { id: true } });
  for (const s of late) await followYunku(s.id, 60_000);
}


/** The built-in cabinet simulator: plays the cabinet's part on a timer for test cabinets. */
async function simulate(swapId: string) {
  const swap = await prisma.opsSwap.findUnique({ where: { id: swapId }, include: { cabinet: true } });
  if (!swap?.cabinet.simulated || !ACTIVE.includes(swap.status)) return;
  const age = Date.now() - swap.stepAt.getTime();
  const pending = await prisma.opsCabinetCommand.findMany({ where: { swapId, status: 'pending' } });
  for (const c of pending) {
    if (age > 1500) {
      await prisma.opsCabinetDoor.update({ where: { cabinetId_number: { cabinetId: c.cabinetId, number: c.door } }, data: { open: true } });
      await onCabinetCommandResult(c.id, true, 'simulated');
    }
  }
  if (swap.status === 'return_door_open' && age > 8000) {
    // The rider puts in the pack that is on their bike (or a test pack).
    let pack = await prisma.opsBattery.findFirst({ where: { bikeUnitId: swap.bikeUnitId } });
    if (!pack) {
      const dev = await prisma.opsDevice.findUnique({ where: { bikeUnitId: swap.bikeUnitId } });
      pack = await prisma.opsBattery.create({ data: { serial: `SIM-${swap.bikeUnitId.slice(0, 8).toUpperCase()}`, status: 'in_bike', bikeUnitId: swap.bikeUnitId, soc: dev?.chargePercent ?? 17, soh: 92 } });
    }
    await prisma.opsCabinetDoor.update({ where: { cabinetId_number: { cabinetId: swap.cabinetId, number: swap.returnDoor } }, data: { open: false, batterySerial: pack.serial, state: 0 } });
    await onDoorReport(swap.cabinetId, swap.returnDoor, { open: false, batterySerial: pack.serial });
  }
  if (swap.status === 'collect_door_open' && age > 8000 && swap.collectDoor) {
    await prisma.opsCabinetDoor.update({ where: { cabinetId_number: { cabinetId: swap.cabinetId, number: swap.collectDoor } }, data: { open: false, batterySerial: null, state: 2 } });
    await onDoorReport(swap.cabinetId, swap.collectDoor, { open: false, batterySerial: null });
  }
}

/** The rider's view of a swap (shape of rider-app's Swap model). */
export async function swapView(swapId: string, userId: string) {
  await simulate(swapId).catch((e) => logger.warn({ e: (e as Error).message }, 'Swap simulator'));
  await followYunku(swapId);
  await checkTimeout(swapId);
  const s = await prisma.opsSwap.findUnique({ where: { id: swapId }, include: { cabinet: true } });
  if (!s || s.userId !== userId) return null;
  return {
    id: s.id,
    number: s.number,
    stationId: s.cabinetId,
    stationName: s.cabinet.name,
    startedAt: s.startedAt.toISOString(),
    via: s.via,
    status: s.status,
    returnDoor: s.returnDoor, // 0 until the cabinet has picked it
    collectDoor: s.collectDoor ?? 0,
    doors: s.cabinet.doors,
    failureReason: s.failureReason,
    receipt: s.status === 'complete'
      ? { number: s.number, returnedChargePercent: s.returnedSoc ?? 0, newChargePercent: s.issuedSoc ?? 0, charged: s.paymentStatus === 'paid' ? Number(s.price ?? 0) : 0, owed: s.paymentStatus === 'failed' ? Number(s.price ?? 0) : 0, completedAt: (s.completedAt ?? new Date()).toISOString() }
      : undefined,
  };
}

/** The swap this rider has under way, e.g. after the app was closed or a card was tapped. */
export async function activeSwap(userId: string) {
  const s = await prisma.opsSwap.findFirst({ where: { userId, status: { in: ACTIVE } }, orderBy: { startedAt: 'desc' }, select: { id: true } });
  const v = s ? await swapView(s.id, userId) : null;
  return v && ACTIVE.includes(v.status) ? v : null;
}

/**
 * Background sweep (gateway loop): moves simulated cabinets along, times out stuck swaps,
 * and answers maintenance door-opens on simulated cabinets. Safe to run often.
 */
export async function sweepSwaps() {
  const active = await prisma.opsSwap.findMany({ where: { status: { in: ACTIVE } }, select: { id: true } });
  for (const s of active) {
    await simulate(s.id).catch((e) => logger.warn({ e: (e as Error).message }, 'Swap simulator'));
    await followYunku(s.id);
    await checkTimeout(s.id);
  }
  await followLate();
  const simIds = (await prisma.opsCabinet.findMany({ where: { simulated: true }, select: { id: true } })).map((c) => c.id);
  const sim = simIds.length ? await prisma.opsCabinetCommand.findMany({ where: { status: 'pending', swapId: null, cabinetId: { in: simIds } } }) : [];
  for (const c of sim) {
    await prisma.opsCabinetDoor.updateMany({ where: { cabinetId: c.cabinetId, number: c.door }, data: { open: false } });
    await onCabinetCommandResult(c.id, true, 'simulated');
  }
}
