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
// Cabinets marked `simulated` are driven by the built-in simulator, for testing the whole
// flow without hardware.
// ============================================================
import crypto from 'crypto';
import prisma from '../prisma';
import logger from '../logger';
import { ensureWallet } from '../wallet';
import { postLedgerEntries } from '../ledger';
import { isOpenNow, nextSwapNumber, openIncident } from './common';
import { getOpsSettings, priceFor } from './settings';
import { alertRider } from './rider-push';

export class SwapError extends Error {
  constructor(message: string, public status: number, public code: string) {
    super(message);
  }
}

const ACTIVE = ['checking_door', 'return_door_open', 'checking_battery', 'collect_door_open'];

/** "DANDOEV-DOOR:CAB-001:05" (the QR on each door) or "door:05" typed in the app. */
export function parseDoorCode(code: string): { cabinetCode?: string; door: number } | null {
  const c = code.trim();
  const qr = /^DANDOEV-DOOR:([A-Za-z0-9_-]+):(\d{1,2})$/i.exec(c);
  if (qr) return { cabinetCode: qr[1], door: Number(qr[2]) };
  const typed = /^door:(\d{1,2})$/i.exec(c);
  return typed ? { door: Number(typed[1]) } : null;
}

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

export async function startSwap(input: { userId: string; bikeUnitId: string; stationId?: string; doorCode: string; idempotencyKey: string }) {
  const key = `${input.userId}:${input.idempotencyKey}`;
  const existing = await prisma.opsSwap.findUnique({ where: { idempotencyKey: key } });
  if (existing) return swapView(existing.id, input.userId);

  const parsed = parseDoorCode(input.doorCode);
  if (!parsed) throw new SwapError("That code isn't a DandoEv cabinet door. Scan the code on the door, or type its number.", 400, 'bad_code');
  const cabinet = parsed.cabinetCode
    ? await prisma.opsCabinet.findUnique({ where: { code: parsed.cabinetCode } })
    : input.stationId ? await prisma.opsCabinet.findUnique({ where: { id: input.stationId } }) : null;
  if (!cabinet) throw new SwapError("We don't recognise that cabinet.", 404, 'unknown_cabinet');
  if (!cabinet.online || cabinet.maintenance) throw new SwapError("This cabinet can't take swaps right now. Try another station.", 409, 'cabinet_unavailable');
  if (!isOpenNow(cabinet.openFrom, cabinet.openTo)) throw new SwapError('This station is closed now.', 409, 'closed');

  const door = await prisma.opsCabinetDoor.findUnique({ where: { cabinetId_number: { cabinetId: cabinet.id, number: parsed.door } } });
  if (!door || door.outOfService || door.state === 3) throw new SwapError('That door is out of service. Pick another empty door.', 409, 'door_unavailable');
  if (door.batterySerial || door.state !== 2) throw new SwapError('That door has a battery in it. Pick an empty door.', 409, 'door_not_empty');

  const busy = await prisma.opsSwap.findFirst({ where: { userId: input.userId, status: { in: ACTIVE } } });
  if (busy) throw new SwapError('You already have a swap in progress.', 409, 'swap_in_progress');

  if (!(await readyDoor(cabinet.id, parsed.door))) throw new SwapError('No charged batteries here right now. Try another station.', 409, 'none_ready');

  // The price follows the charge returned; check now that the wallet can cover it.
  const settings = await getOpsSettings();
  const device = await prisma.opsDevice.findUnique({ where: { bikeUnitId: input.bikeUnitId } });
  const estimate = priceFor(device?.chargePercent, settings.pricing.bands);
  if (estimate) {
    const wallet = await ensureWallet(prisma, input.userId);
    if (Number(wallet.mainBalance) < estimate) {
      throw new SwapError(`This swap costs ₦${estimate.toLocaleString('en-NG')}. Top up your wallet first.`, 402, 'insufficient_funds');
    }
  }

  const swap = await prisma.opsSwap.create({
    data: {
      number: await nextSwapNumber(), userId: input.userId, bikeUnitId: input.bikeUnitId, cabinetId: cabinet.id,
      idempotencyKey: key, status: 'checking_door', returnDoor: parsed.door,
    },
  });
  await queueOpen(cabinet.id, parsed.door, 'swap_return', swap.id);
  logger.info({ swap: swap.number, cabinet: cabinet.code, door: parsed.door }, 'Swap started');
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

async function completeSwap(swapId: string) {
  const settings = await getOpsSettings();
  const swap = await prisma.opsSwap.findUnique({ where: { id: swapId }, include: { cabinet: true } });
  if (!swap || swap.status !== 'collect_door_open') return;
  const price = priceFor(swap.returnedSoc, settings.pricing.bands);

  let paymentStatus = 'not_charged';
  let ledgerGroupId: string | null = null;
  try {
    await prisma.$transaction(async (tx) => {
      if (price && price > 0) {
        const wallet = await ensureWallet(tx, swap.userId);
        if (Number(wallet.mainBalance) < price) throw new Error('insufficient');
        await tx.wallet.update({ where: { id: wallet.id }, data: { mainBalance: { decrement: price } } });
        ledgerGroupId = crypto.randomUUID();
        await postLedgerEntries(tx, [
          { account: `wallet_main:${swap.userId}`, debit: price, credit: 0, reference: swap.number, details: `Battery swap at ${swap.cabinet.name}` },
          { account: 'platform_revenue:battery_swap', debit: 0, credit: price, reference: swap.number, details: `Battery swap at ${swap.cabinet.name}` },
        ], ledgerGroupId);
        paymentStatus = 'paid';
      }
      // Custody: returned pack into the cabinet, new pack onto the bike (BAT-02).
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
      await tx.opsSwap.update({ where: { id: swapId }, data: { status: 'complete', completedAt: new Date(), price: price ?? 0, charged: paymentStatus === 'paid', paymentStatus, ledgerGroupId } });
    });
  } catch (e) {
    if ((e as Error).message !== 'insufficient') throw e;
    // The rider already has the battery: complete it, and record what is owed.
    await prisma.opsSwap.update({ where: { id: swapId }, data: { status: 'complete', completedAt: new Date(), price: price ?? 0, paymentStatus: 'failed' } });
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
  const swap = await prisma.opsSwap.update({ where: { id: swapId }, data: { status: 'failed', failureReason: reason, paymentStatus: 'not_charged', completedAt: new Date() } });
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
  const msg = swap.status === 'collect_door_open'
    ? "We didn't see the door close. If you have the new battery, you're fine: staff will check. You haven't been charged yet."
    : 'The swap timed out. You haven\'t been charged.';
  await failSwap(swapId, msg, swap.status === 'collect_door_open' || swap.status === 'checking_battery');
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
  await checkTimeout(swapId);
  const s = await prisma.opsSwap.findUnique({ where: { id: swapId }, include: { cabinet: true } });
  if (!s || s.userId !== userId) return null;
  return {
    id: s.id,
    number: s.number,
    stationName: s.cabinet.name,
    status: s.status,
    returnDoor: s.returnDoor,
    collectDoor: s.collectDoor ?? 0,
    doors: s.cabinet.doors,
    failureReason: s.failureReason,
    receipt: s.status === 'complete'
      ? { number: s.number, returnedChargePercent: s.returnedSoc ?? 0, newChargePercent: s.issuedSoc ?? 0, charged: s.paymentStatus === 'paid' ? Number(s.price ?? 0) : 0, completedAt: (s.completedAt ?? new Date()).toISOString() }
      : undefined,
  };
}

/**
 * Background sweep (gateway loop): moves simulated cabinets along, times out stuck swaps,
 * and answers maintenance door-opens on simulated cabinets. Safe to run often.
 */
export async function sweepSwaps() {
  const active = await prisma.opsSwap.findMany({ where: { status: { in: ACTIVE } }, select: { id: true } });
  for (const s of active) {
    await simulate(s.id).catch((e) => logger.warn({ e: (e as Error).message }, 'Swap simulator'));
    await checkTimeout(s.id);
  }
  const simIds = (await prisma.opsCabinet.findMany({ where: { simulated: true }, select: { id: true } })).map((c) => c.id);
  const sim = simIds.length ? await prisma.opsCabinetCommand.findMany({ where: { status: 'pending', swapId: null, cabinetId: { in: simIds } } }) : [];
  for (const c of sim) {
    await prisma.opsCabinetDoor.updateMany({ where: { cabinetId: c.cabinetId, number: c.door }, data: { open: false } });
    await onCabinetCommandResult(c.id, true, 'simulated');
  }
}
