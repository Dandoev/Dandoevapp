// ============================================================
// Yunku cabinets as DandoEv stations: a once-a-minute sync of stations, doors and batteries,
// staff door control, and the rider ↔ battery pairing Yunku needs before a swap.
//
// A cabinet found on the Yunku account is added by itself, in maintenance, so staff check its
// name, address and hours before riders see it as open. After that Yunku only updates what
// the cabinet knows (online, doors, batteries), never what staff typed.
//
// Yunku's cabinets choose the doors and batteries themselves. So a door or battery staff
// block here is also switched off on the cabinet, and the lowest charge it may hand out
// follows Operations → Settings.
// ============================================================
import prisma from '../prisma';
import logger from '../logger';
import { openIncident } from './common';
import { getOpsSettings } from './settings';
import { doorState, hoursFrom, yunkuCall, yunkuConfig, YunkuError, yunkuUser } from './yunku';

const STAFF = 'dandoev-ops'; // Yunku asks for an admin ID; it needn't exist on their side
const PAGE = 300;
const BLOCKED = ['quarantined', 'repair', 'retired', 'missing'];

type Row = Record<string, unknown>;
const n = (v: unknown) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const s = (v: unknown) => (v == null ? '' : String(v).trim());
const list = (v: unknown): Row[] => {
  if (Array.isArray(v)) return v as Row[];
  const o = v as { rows?: unknown; records?: unknown; list?: unknown } | null;
  const inner = o && (o.rows ?? o.records ?? o.list);
  return Array.isArray(inner) ? (inner as Row[]) : [];
};

async function all(path: string): Promise<Row[]> {
  const out: Row[] = [];
  for (let pageNum = 1; pageNum <= 20; pageNum++) {
    const rows = list(await yunkuCall(path, { pageNum, pageSize: PAGE }));
    out.push(...rows);
    if (rows.length < PAGE) break;
  }
  return out;
}

/** How the last sync went, for the Stations page. */
export const yunkuLink: { at: Date | null; error: string | null; cabinets: number } = { at: null, error: null, cabinets: 0 };

let syncing: Promise<void> | null = null;
let lastSync = 0;

/** Every minute from the gateway loop; `force` for the staff button. Never throws. */
export async function syncYunku(force = false): Promise<void> {
  if (syncing) return syncing;
  if (!force && Date.now() - lastSync < 60_000) return;
  lastSync = Date.now();
  syncing = (async () => {
    if (!(await yunkuConfig())) return;
    try {
      const [places, live] = await Promise.all([all('admin/deviceList'), all('admin/deviceSelectList')]);
      for (const p of places) await importCabinet(p);
      for (const l of live) await applyStatus(l);
      Object.assign(yunkuLink, { at: new Date(), error: null, cabinets: places.length });
    } catch (e) {
      yunkuLink.error = (e as Error).message;
      logger.warn({ e: (e as Error).message }, 'Yunku sync failed');
    }
  })().finally(() => { syncing = null; });
  return syncing;
}

async function importCabinet(p: Row) {
  const code = s(p.deviceCode);
  if (!code) return;
  if (await prisma.opsCabinet.findUnique({ where: { code }, select: { id: true } })) return;
  const hours = hoursFrom(p.businessHours);
  const lat = n(p.latitudeWgs84), lng = n(p.longitudeWgs84);
  const address = s(p.address) || [s(p.area), s(p.city), s(p.province)].filter(Boolean).join(', ') || s(p.deviceLocation);
  const c = await prisma.opsCabinet.create({
    data: {
      code, provider: 'yunku', name: s(p.deviceName) || code, address, lat: lat ?? 0, lng: lng ?? 0, doors: Math.max(1, n(p.portNum) ?? 12),
      maintenance: true, ...(hours ? { openFrom: hours[0], openTo: hours[1] } : {}),
    },
  });
  await openIncident({ severity: 'low', kind: 'new_cabinet', title: `New cabinet ${code} added from Yunku`, details: 'Check its name, address, location and hours in Stations, then take it out of maintenance to open it to riders.', assetType: 'cabinet', assetId: c.id });
  await pushThreshold(code).catch((e) => logger.warn({ code, e: (e as Error).message }, 'Yunku threshold not set'));
}

/** One cabinet's live state, straight from Yunku (before a swap, so nobody is sent to an empty cabinet). */
export async function refreshCabinet(code: string) {
  for (const row of list(await yunkuCall('admin/deviceSelectList', { pageNum: 1, pageSize: 10, deviceCode: code }))) {
    if (s(row.deviceCode) === code) await applyStatus(row);
  }
}

async function applyStatus(row: Row) {
  const cab = await prisma.opsCabinet.findUnique({ where: { code: s(row.deviceCode) } });
  if (!cab || cab.provider !== 'yunku') return;
  const online = n(row.onlineStatus) === 1;
  let ports: Port[] = list(row.portsDetails).map(portOf);
  if (online) {
    // Health, temperature and whether a door is open or switched off are only in the cabinet's own details.
    const detail = await yunkuCall('admin/getDeviceDetail', { deviceCode: cab.code }).then(list).catch(() => []);
    if (detail.length) ports = detail.map(portOf);
  }
  ports = ports.filter((p) => p.number > 0);
  const now = new Date();
  const doors = Math.max(cab.doors, ...ports.map((p) => p.number));
  await prisma.opsCabinet.update({ where: { id: cab.id }, data: { online, doors, ...(online ? { lastSeenAt: now } : {}) } });
  if (cab.online && !online && !cab.maintenance) await openIncident({ severity: 'high', kind: 'cabinet_offline', title: `${cab.name} went offline`, assetType: 'cabinet', assetId: cab.id });
  if (!online) return; // an offline cabinet's doors are old news
  const settings = await getOpsSettings();
  const before = new Map((await prisma.opsCabinetDoor.findMany({ where: { cabinetId: cab.id } })).map((d) => [d.number, d]));
  for (const p of ports) {
    const { number, box, serial } = p, state = doorState(box);
    const data = { state, batterySerial: serial, attrs: p.raw as object, ...(p.open == null ? {} : { open: p.open }), ...(p.off == null ? {} : { outOfService: p.off }) };
    const old = before.get(number);
    await prisma.opsCabinetDoor.upsert({ where: { cabinetId_number: { cabinetId: cab.id, number } }, create: { cabinetId: cab.id, number, ...data }, update: data });
    if (box === 5 && old && old.state !== 3) await openIncident({ severity: 'medium', kind: 'door_fault', title: `${cab.name}: door ${number} reports a fault`, assetType: 'cabinet', assetId: cab.id });
    if (serial) await batteryInDoor(cab, number, serial, p, box === 2 || (p.soc ?? 0) >= settings.battery.readyMinSoc, settings.battery);
  }
  // Batteries that left without a swap (staff opened the door): no longer here.
  const here = ports.map((p) => p.serial).filter((x): x is string => !!x);
  if (ports.length) await prisma.opsBattery.updateMany({ where: { cabinetId: cab.id, serial: { notIn: here }, status: { in: ['ready', 'charging'] } }, data: { cabinetId: null, door: null, status: 'in_transit' } });
}

interface Port { number: number; box: number | null; serial: string | null; soc: number | null; soh: number | null; temp: number | null; typeId: number | null; open: boolean | null; off: boolean | null; raw: Row }
/** A door from either list: the two name the same things differently. */
function portOf(p: Row): Port {
  const box = n(p.boxStatus);
  return {
    number: n(p.doorId ?? p.port) ?? 0, box, serial: box === 0 ? null : s(p.batterySn).toUpperCase() || null,
    soc: n(p.batterySoc ?? p.soc), soh: n(p.batterySoh) || null, temp: n(p.temperature), typeId: n(p.categoryId ?? p.batteryTypeId) || null,
    open: n(p.doorStatus) == null ? null : n(p.doorStatus) === 1, off: n(p.enabledStatus) == null ? null : n(p.enabledStatus) === 2, raw: p,
  };
}

async function batteryInDoor(cab: { id: string; code: string }, door: number, serial: string, p: Port, full: boolean, limits: { quarantineTempC: number }) {
  const { soc, soh, temp, typeId } = p; // temp: inside the door, the nearest thing to the battery's own
  const reading = { cabinetId: cab.id, door, bikeUnitId: null, lastReadingAt: new Date(), ...(soc != null ? { soc } : {}), ...(soh != null ? { soh } : {}), ...(typeId ? { providerTypeId: typeId } : {}), ...(temp != null ? { tempCell: temp } : {}) };
  // Just handed to a rider: this list may be from a second before that.
  const known = await prisma.opsBattery.findUnique({ where: { serial } });
  if (known?.bikeUnitId && Date.now() - known.updatedAt.getTime() < 60_000) return;
  // Yunku only gives a type to batteries registered on DandoEv's account: any other stays 'unknown'.
  const pack = await prisma.opsBattery.upsert({ where: { serial }, create: { serial, status: typeId ? 'charging' : 'unknown', ...reading }, update: reading });
  if (BLOCKED.includes(pack.status)) return;
  if (temp != null && temp >= limits.quarantineTempC) {
    await prisma.opsBattery.update({ where: { id: pack.id }, data: { status: 'quarantined', quarantineReason: `Temperature ${temp}°C` } });
    await prisma.opsBatteryEvent.create({ data: { batteryId: pack.id, kind: 'quarantined', source: 'cabinet', details: `Temperature ${temp}°C` } });
    await openIncident({ severity: 'high', kind: 'battery_quarantine', title: `Battery ${serial} quarantined: too hot`, assetType: 'battery', assetId: pack.id });
    await setDoor(cab, door, false).catch((e) => logger.error({ code: cab.code, door, e: (e as Error).message }, 'Could not block a hot battery’s door'));
    return;
  }
  const status = !typeId && pack.status === 'unknown' ? 'unknown' : full ? 'ready' : 'charging';
  if (pack.status !== status) await prisma.opsBattery.update({ where: { id: pack.id }, data: { status } });
}

// ---- Staff control ----

export const openDoor = (code: string, port: number) => yunkuCall('admin/operateDevice', { deviceCode: code, userId: STAFF, type: 1, port });
/** Off: the cabinet won't hand out what is inside or take a battery there. */
export const switchDoor = (code: string, port: number, on: boolean) => yunkuCall('admin/operateDevice', { deviceCode: code, userId: STAFF, type: on ? 3 : 2, port });

async function setDoor(cab: { id: string; code: string }, number: number, on: boolean) {
  await switchDoor(cab.code, number, on);
  await prisma.opsCabinetDoor.updateMany({ where: { cabinetId: cab.id, number }, data: { outOfService: !on } });
}

/** The lowest charge this cabinet may hand out, from Operations → Settings. */
export async function pushThreshold(code: string) {
  const min = (await getOpsSettings()).battery.readyMinSoc;
  await yunkuCall('admin/deviceThresholdValueUpdate', { deviceCode: code, userId: STAFF, exchangeValue: Math.max(0, Math.min(100, Math.round(min))) });
}

export async function pushThresholdToAll(): Promise<string[]> {
  if (!(await yunkuConfig())) return [];
  const failed: string[] = [];
  for (const c of await prisma.opsCabinet.findMany({ where: { provider: 'yunku' }, select: { code: true, name: true } })) {
    await pushThreshold(c.code).catch(() => { failed.push(c.name); });
  }
  return failed;
}

/** A battery staff stop (or allow again) while it sits in a Yunku cabinet. */
export async function blockBattery(serial: string, blocked: boolean) {
  const p = await prisma.opsBattery.findUnique({ where: { serial } });
  const c = p?.cabinetId && p.door ? await prisma.opsCabinet.findUnique({ where: { id: p.cabinetId } }) : null;
  if (c?.provider === 'yunku') await setDoor(c, p!.door!, !blocked);
}

/** Registers batteries on Yunku: without this a cabinet locks its door on them. Returns the ones refused. */
export async function registerBatteries(serials: string[], typeId: number): Promise<string[]> {
  const r = await yunkuCall<Row>('admin/battersInsert', { batterySns: serials.join(','), batteryTypeId: typeId });
  const refused = (Array.isArray(r) ? r : (r.falseBatterySns as unknown[]) ?? []).map((x) => String(x).trim().toUpperCase());
  for (const serial of serials.filter((x) => !refused.includes(x))) {
    await prisma.opsBattery.upsert({ where: { serial }, create: { serial, status: 'in_transit', providerTypeId: typeId }, update: { providerTypeId: typeId } });
    await prisma.opsBattery.updateMany({ where: { serial, status: 'unknown' }, data: { status: 'in_transit' } });
  }
  return refused;
}

export async function batteryType(serial: string): Promise<{ id: number; name: string } | null> {
  try {
    const r = await yunkuCall<Row | Row[]>('admin/batterySnFindType', { batterySn: serial });
    const row = Array.isArray(r) ? r[0] : r;
    const id = n(row?.batteryTypeId);
    return id ? { id, name: s(row.name) } : null;
  } catch (e) {
    if (e instanceof YunkuError && e.code === 0) return null; // not registered
    throw e;
  }
}

export const addBatteryType = (name: string, capacityAh: number, volts: number) => yunkuCall('admin/batteryTypeInsert', { batteryTypeName: name, capacity: capacityAh, voltage: volts });

// ---- Pairing a rider with the battery on their bike ----

/**
 * Yunku only swaps a battery it has paired with this rider. Puts that right just before each
 * swap, whatever happened since: another battery fitted by staff, a bike that changed hands.
 */
export async function pairRiderBattery(userId: string, serial: string, categoryId: number) {
  const me = yunkuUser(userId);
  await yunkuCall('syncUserInfo', { ...me, status: 0 }).catch((e) => {
    if (!(e instanceof YunkuError) || e.code !== 0) throw e; // code 0: already known there
    logger.info({ e: e.message }, 'Yunku user not updated');
  });
  const bound = async (by: Record<string, string>) => {
    try {
      const r = await yunkuCall<Row | Row[]>('selectUserBatteryBinding', by);
      return Array.isArray(r) ? r : list(r).length ? list(r) : [r];
    } catch (e) {
      if (e instanceof YunkuError && e.code === 0) return [];
      throw e;
    }
  };
  const sn = (r: Row) => s(r.batteryNum ?? r.batterySn).toUpperCase();
  const pairs = [...await bound({ openId: me.openId, phone: me.phone }), ...await bound({ batterySn: serial })].filter((r) => sn(r));
  let paired = false;
  const done = new Set<string>();
  for (const r of pairs) {
    const openId = s(r.openId) || me.openId, phone = s(r.phone) || me.phone;
    if (openId === me.openId && sn(r) === serial) { paired = true; continue; }
    if (done.has(openId + sn(r))) continue;
    done.add(openId + sn(r));
    await yunkuCall('syncUserBatteryBinding', { openId, phone, status: 0, batterySn: sn(r), categoryId: n(r.categoryId) ?? categoryId });
  }
  if (!paired) await yunkuCall('syncUserBatteryBinding', { ...me, status: 1, batterySn: serial, categoryId });
}

// ---- Evidence during a swap ----

export async function doorsOf(code: string): Promise<Map<number, { open: boolean; serial: string | null }>> {
  const rows = list(await yunkuCall('getDeviceDetail', { deviceCode: code }));
  return new Map(rows.filter((r) => n(r.doorId)).map((r) => [n(r.doorId)!, { open: n(r.doorStatus) === 1, serial: s(r.batterySn).toUpperCase() || null }]));
}
