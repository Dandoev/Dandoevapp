// ============================================================
// China Tower battery-swap cabinet, TCP interface spec V1.2.
// UTF-8 JSON objects over TCP, one after another (no delimiter guaranteed).
//
//   110 → 111  login           310 → 311  attribute report (every 30 s, full every 20 min)
//   410 → 411  alarm report    500 / 501  remote control (we send 500, cabinet answers 501)
//   210 / 211  config query
//
// Every message carries devId, devType (1 battery, 2 cabinet) and txnNo (13-digit ms
// timestamp). Replies echo the same txnNo. Attributes and alarms come as lists of
// { id, doorId, value } signals; signal ids are defined in the spec's appendix
// (信号量表). Only a few are known from the spec's examples, so the map is overridable
// with the TOWER_SIGNALS env var (JSON) once the appendix is supplied.
// ============================================================
import prisma from '../prisma';
import logger from '../logger';
import { openIncident } from './common';
import { getOpsSettings } from './settings';
import { onCabinetCommandResult, onDoorReport } from './swap-engine';

export interface TowerSignals {
  batterySerial: string; // per door: serial of the pack in the door ('' / '0' = empty)
  doorState: string; // per door: 0 charging | 1 full | 2 empty | 3 fault
  doorOpen?: string; // per door: 1 open, 0 closed (if the cabinet reports it)
  cabinetState?: string; // cabinet: 0 init | 1 idle | 2 swapping | 3 returning | 4 taking | 5 fault
  soc?: string; soh?: string; packVolts?: string; tempCell?: string; cycles?: string;
  openDoorControl: string; // signal id used in a 500 command to open a door
}

const DEFAULT_SIGNALS: TowerSignals = {
  batterySerial: '02106001',
  doorState: '02103001',
  openDoorControl: process.env.TOWER_SIGNAL_OPEN_DOOR || '04101001', // ⚠ placeholder until the appendix is supplied
};

export function towerSignals(): TowerSignals {
  try {
    return { ...DEFAULT_SIGNALS, ...(process.env.TOWER_SIGNALS ? JSON.parse(process.env.TOWER_SIGNALS) : {}) };
  } catch {
    logger.error('TOWER_SIGNALS is not valid JSON; using defaults');
    return DEFAULT_SIGNALS;
  }
}

export type TowerMsg = Record<string, unknown> & { msgType?: number; devId?: string; devType?: number; txnNo?: string | number };

/** Splits a TCP byte stream into JSON objects by brace depth (strings respected). */
export class JsonStream {
  private buf = '';
  push(chunk: string): TowerMsg[] {
    this.buf += chunk;
    const out: TowerMsg[] = [];
    let depth = 0, start = -1, inStr = false, esc = false;
    let consumed = 0;
    for (let i = 0; i < this.buf.length; i++) {
      const ch = this.buf[i];
      if (inStr) {
        if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') { if (depth === 0) start = i; depth++; }
      else if (ch === '}' && depth > 0) {
        depth--;
        if (depth === 0 && start >= 0) {
          try { out.push(JSON.parse(this.buf.slice(start, i + 1))); } catch { logger.warn('Cabinet sent malformed JSON'); }
          consumed = i + 1; start = -1;
        }
      }
    }
    this.buf = depth === 0 ? '' : this.buf.slice(start >= 0 ? start : consumed);
    if (this.buf.length > 256 * 1024) this.buf = ''; // runaway: drop
    return out;
  }
}

const txn = () => String(Date.now());
const sigList = (m: TowerMsg, key: string) => (Array.isArray(m[key]) ? (m[key] as Record<string, unknown>[]) : []);
const sigId = (s: Record<string, unknown>) => String(s.id ?? s.signalId ?? s.sigId ?? '');
const doorOf = (s: Record<string, unknown>) => (s.doorId == null ? null : Number(s.doorId));
const val = (s: Record<string, unknown>) => (s.value ?? s.val ?? s.v);

function reply(m: TowerMsg, extra: Record<string, unknown> = {}) {
  return { msgType: Number(m.msgType) + 1, devId: m.devId, devType: m.devType ?? 2, txnNo: m.txnNo, result: 0, ...extra };
}

/**
 * Handles one message from a cabinet. Returns { cabinetId, replies } —
 * cabinetId is null if the cabinet isn't registered (the gateway closes the link).
 */
export async function handleTower(m: TowerMsg, knownCabinetId: string | null): Promise<{ cabinetId: string | null; replies: object[] }> {
  const devId = String(m.devId ?? '');
  const type = Number(m.msgType);
  const cab = knownCabinetId
    ? await prisma.opsCabinet.findUnique({ where: { id: knownCabinetId } })
    : devId ? await prisma.opsCabinet.findUnique({ where: { code: devId } }) : null;
  if (!cab) {
    logger.warn({ devId, type }, 'Unregistered cabinet tried to connect');
    return { cabinetId: null, replies: type === 110 ? [reply(m, { result: 1 })] : [] };
  }
  const now = new Date();
  await prisma.opsCabinet.update({
    where: { id: cab.id },
    data: {
      online: true, lastSeenAt: now,
      ...(type === 110 ? {
        imsi: (m.imsi as string) ?? cab.imsi,
        hardVersion: (m.hardVer as string) ?? (m.hardVersion as string) ?? cab.hardVersion,
        softVersion: (m.softVer as string) ?? (m.softVersion as string) ?? cab.softVersion,
      } : {}),
    },
  });

  switch (type) {
    case 110:
      return { cabinetId: cab.id, replies: [reply(m, { time: now.getTime() })] };
    case 310:
      await onAttributes(cab.id, sigList(m, 'attrList'));
      return { cabinetId: cab.id, replies: [reply(m)] };
    case 410:
      await onAlarms(cab.id, cab.code, sigList(m, 'alarmList'));
      return { cabinetId: cab.id, replies: [reply(m)] };
    case 501: {
      const cmdId = (m.cmdId as string) ?? (m.reqTxnNo ? await commandByTxn(String(m.reqTxnNo)) : await commandByTxn(String(m.txnNo)));
      const ok = Number(m.result ?? 0) === 0;
      if (cmdId) await onCabinetCommandResult(cmdId, ok, ok ? 'Cabinet opened the door' : `Cabinet refused (${String(m.result)})`);
      return { cabinetId: cab.id, replies: [] };
    }
    case 211:
      return { cabinetId: cab.id, replies: [] };
    default:
      return { cabinetId: cab.id, replies: Number.isFinite(type) && type % 2 === 0 && type > 0 ? [reply(m)] : [] };
  }
}

// Commands sent in this process, txnNo → command id (the cabinet echoes txnNo in 501).
const SENT = new Map<string, string>();
async function commandByTxn(t: string) { const id = SENT.get(t); SENT.delete(t); return id ?? null; }

async function onAttributes(cabinetId: string, list: Record<string, unknown>[]) {
  const S = towerSignals();
  const byDoor = new Map<number, Record<string, unknown>>();
  for (const s of list) {
    const d = doorOf(s), id = sigId(s);
    if (d == null || !Number.isFinite(d)) {
      if (S.cabinetState && id === S.cabinetState) await prisma.opsCabinet.update({ where: { id: cabinetId }, data: { status: Number(val(s)) } });
      continue;
    }
    const cur = byDoor.get(d) ?? {};
    cur[id] = val(s);
    byDoor.set(d, cur);
  }
  const settings = await getOpsSettings();
  for (const [number, attrs] of byDoor) {
    const door = await prisma.opsCabinetDoor.findUnique({ where: { cabinetId_number: { cabinetId, number } } });
    if (!door) continue;
    const rawSerial = attrs[S.batterySerial];
    const serial = rawSerial == null ? door.batterySerial : (String(rawSerial).trim() && !/^0+$/.test(String(rawSerial).trim()) ? String(rawSerial).trim().toUpperCase() : null);
    const state = attrs[S.doorState] != null ? Number(attrs[S.doorState]) : door.state;
    const open = S.doorOpen && attrs[S.doorOpen] != null ? String(attrs[S.doorOpen]) === '1' : rawSerial != null && serial !== door.batterySerial ? false : door.open;
    await prisma.opsCabinetDoor.update({
      where: { id: door.id },
      data: { batterySerial: serial, state: Number.isFinite(state) ? state : door.state, open, attrs: { ...((door.attrs as object) ?? {}), ...attrs } as object },
    });

    // Battery readings, if the cabinet reports them.
    if (serial) {
      const n = (k?: string) => (k && attrs[k] != null && Number.isFinite(Number(attrs[k])) ? Number(attrs[k]) : undefined);
      const reading = { soc: n(S.soc), soh: n(S.soh), packVolts: n(S.packVolts), tempCell: n(S.tempCell), cycles: n(S.cycles) };
      const pack = await prisma.opsBattery.upsert({
        where: { serial },
        update: { cabinetId, door: number, bikeUnitId: null, lastReadingAt: new Date(), ...Object.fromEntries(Object.entries(reading).filter(([, v]) => v !== undefined)) },
        // A serial we've never registered stays 'unknown': it is never issued, and a swap
        // that returns it releases nothing (staff register real packs first).
        create: { serial, status: 'unknown', cabinetId, door: number, lastReadingAt: new Date(), ...Object.fromEntries(Object.entries(reading).filter(([, v]) => v !== undefined)) },
      });
      if (!['quarantined', 'repair', 'retired', 'missing', 'unknown'].includes(pack.status)) {
        const hot = pack.tempCell != null && pack.tempCell >= settings.battery.quarantineTempC;
        if (hot) {
          await prisma.opsBattery.update({ where: { id: pack.id }, data: { status: 'quarantined', quarantineReason: `Cell temperature ${pack.tempCell}°C` } });
          await prisma.opsBatteryEvent.create({ data: { batteryId: pack.id, kind: 'quarantined', source: 'cabinet', details: `Cell temperature ${pack.tempCell}°C` } });
          await openIncident({ severity: 'high', kind: 'battery_quarantine', title: `Battery ${serial} quarantined: too hot`, assetType: 'battery', assetId: pack.id });
        } else {
          const ready = (pack.soc ?? 0) >= settings.battery.readyMinSoc;
          const status = ready ? 'ready' : 'charging';
          if (pack.status !== status) await prisma.opsBattery.update({ where: { id: pack.id }, data: { status } });
        }
      }
    }
    // A change of contents after a door was opened means it has been closed again.
    if (rawSerial != null && serial !== door.batterySerial) await onDoorReport(cabinetId, number, { open: false, batterySerial: serial });
    if (state === 3 && door.state !== 3) {
      await openIncident({ severity: 'medium', kind: 'door_fault', title: `Door ${number} reports a fault`, assetType: 'cabinet', assetId: cabinetId });
    }
  }
}

async function onAlarms(cabinetId: string, code: string, list: Record<string, unknown>[]) {
  for (const a of list) {
    const d = doorOf(a), id = sigId(a);
    const doorTxt = d != null ? ` at door ${d}` : '';
    const serial = a.batteryId ? String(a.batteryId).trim().toUpperCase() : null;
    if (serial) {
      const pack = await prisma.opsBattery.findUnique({ where: { serial } });
      if (pack && !['quarantined', 'retired'].includes(pack.status)) {
        await prisma.opsBattery.update({ where: { id: pack.id }, data: { status: 'quarantined', quarantineReason: `Cabinet alarm ${id}` } });
        await prisma.opsBatteryEvent.create({ data: { batteryId: pack.id, kind: 'quarantined', source: 'cabinet', details: `Alarm ${id}${doorTxt}` } });
      }
      await openIncident({ severity: 'high', kind: 'battery_quarantine', title: `Battery ${serial}: alarm ${id}${doorTxt}`, details: JSON.stringify(a), assetType: 'battery', assetId: pack?.id ?? serial });
    } else {
      await openIncident({ severity: 'medium', kind: 'cabinet_alarm', title: `Cabinet ${code}: alarm ${id}${doorTxt}`, details: JSON.stringify(a), assetType: 'cabinet', assetId: cabinetId });
    }
  }
}

/** 500 messages for queued door-open commands of the given (connected) cabinets. */
export async function pendingTowerCommands(cabinetIds: string[]): Promise<Record<string, object[]>> {
  if (!cabinetIds.length) return {};
  const S = towerSignals();
  const cmds = await prisma.opsCabinetCommand.findMany({ where: { cabinetId: { in: cabinetIds }, status: 'pending' } });
  const cabs = await prisma.opsCabinet.findMany({ where: { id: { in: cabinetIds } }, select: { id: true, code: true } });
  const out: Record<string, object[]> = {};
  for (const c of cmds) {
    const code = cabs.find((x) => x.id === c.cabinetId)?.code;
    if (!code) continue;
    const t = txn() + String(Math.floor(Math.random() * 10)); // unique even within one ms
    const txnNo = t.slice(-13);
    SENT.set(txnNo, c.id);
    (out[c.cabinetId] ??= []).push({ msgType: 500, devId: code, devType: 2, txnNo, ctrlList: [{ id: S.openDoorControl, doorId: c.door, value: 1 }] });
    await prisma.opsCabinetCommand.update({ where: { id: c.id }, data: { status: 'sent', sentAt: new Date() } });
  }
  return out;
}

/** Commands sent but not answered in 30 s are failed (the swap engine tells the rider). */
export async function expireTowerCommands() {
  const stale = await prisma.opsCabinetCommand.findMany({ where: { status: 'sent', sentAt: { lt: new Date(Date.now() - 30_000) } } });
  for (const c of stale) await onCabinetCommandResult(c.id, false, 'No reply from the cabinet');
}

export async function towerDisconnected(cabinetId: string) {
  await prisma.opsCabinet.update({ where: { id: cabinetId }, data: { online: false } });
  const cab = await prisma.opsCabinet.findUnique({ where: { id: cabinetId } });
  if (cab && !cab.maintenance && !cab.simulated) {
    await openIncident({ severity: 'high', kind: 'cabinet_offline', title: `${cab.name} went offline`, assetType: 'cabinet', assetId: cabinetId });
  }
}
