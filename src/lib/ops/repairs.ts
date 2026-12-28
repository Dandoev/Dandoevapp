// ============================================================
// Faults riders report on their bike, with photos or videos, and the authorised service
// centres they can take it to. Photos and videos are private: only staff open them, through
// links that expire. Centres are set by staff in Admin → Ops · Service.
// ============================================================
import prisma from '../prisma';
import { deletePrivateFiles, uploadPrivateFile, UploadRejectedError, viewableUrl } from '../storage';
import { distanceM, lagosHHMM, openIncident } from './common';
import { RiderControlError } from './rider-control';
import { alertRider } from './rider-push';

/** The parts a rider can pick, by the kind of fault. The rider app shows the same list. */
export const FAULT_PARTS: Record<string, Record<string, string>> = {
  mechanical: { brakes: 'Brakes', tyres: 'Tyres or wheels', chain: 'Chain', steering: 'Steering', frame: 'Frame or seat', other: 'Something else' },
  electrical: { power: 'Won’t switch on', battery: 'Battery', motor: 'Motor', lights: 'Lights or horn', display: 'Display', other: 'Something else' },
  unsure: {},
};
const OPEN = ['sent', 'looking'];
export const FAULT_FILE_MAX_MB = 45;
const MAX_FILES = 8; // the app sends up to 5; room for one sent twice on a bad connection

const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const what = (f: { area: string; part: string | null }) => {
  const part = f.part && f.part !== 'other' ? FAULT_PARTS[f.area]?.[f.part] : null;
  return part ?? (f.area === 'mechanical' ? 'Mechanical fault' : f.area === 'electrical' ? 'Electrical fault' : 'Fault');
};

type Fault = NonNullable<Awaited<ReturnType<typeof prisma.opsFault.findFirst>>>;
const view = (f: Fault) => ({
  id: f.id, title: what(f), area: f.area, part: f.part, note: f.note, canRide: f.canRide, status: f.status, reply: f.reply,
  files: f.files.length, at: f.createdAt.toISOString(), updatedAt: f.updatedAt.toISOString(),
});

// ---------------- Rider: faults ----------------
export async function riderFaults(userId: string, bikeUnitId: string) {
  const rows = await prisma.opsFault.findMany({ where: { userId, bikeUnitId }, orderBy: { createdAt: 'desc' }, take: 20 });
  return { faults: rows.map(view) };
}

/** [key]: the app's Idempotency-Key. The same report sent again returns the first one. */
export async function reportFault(userId: string, bikeUnitId: string, key: string, b: { area?: unknown; part?: unknown; note?: unknown; canRide?: unknown }) {
  const clientKey = `${userId}:${key.slice(0, 80)}`;
  const seen = await prisma.opsFault.findUnique({ where: { clientKey } });
  if (seen) return view(seen);

  const area = typeof b.area === 'string' && Object.hasOwn(FAULT_PARTS, b.area) ? b.area : null;
  if (!area) throw new RiderControlError('Choose the kind of fault.', 400, 'incomplete');
  const part = typeof b.part === 'string' && Object.hasOwn(FAULT_PARTS[area], b.part) ? b.part : null;
  const note = text(b.note, 500);
  if (area !== 'unsure' && !part) throw new RiderControlError('Choose the part with the fault.', 400, 'incomplete');
  if (!note && (!part || part === 'other')) throw new RiderControlError('Say what is wrong with the bike.', 400, 'incomplete');
  if (typeof b.canRide !== 'boolean') throw new RiderControlError('Say whether the bike is safe to ride.', 400, 'incomplete');

  let f: Fault;
  try {
    f = await prisma.opsFault.create({ data: { userId, bikeUnitId, clientKey, area, part, note, canRide: b.canRide } });
  } catch (e) {
    // The same report arrived twice at once.
    const twin = (e as { code?: string }).code === 'P2002' ? await prisma.opsFault.findUnique({ where: { clientKey } }) : null;
    if (twin) return view(twin);
    throw e;
  }
  const unit = await prisma.bikeUnit.findUnique({ where: { id: bikeUnitId }, select: { chassisNumber: true } });
  const severity = !b.canRide || part === 'brakes' || part === 'steering' ? 'high' : 'medium';
  const i = await openIncident({ severity, kind: 'rider_fault', title: `Rider reported: ${what(f)} · ${unit?.chassisNumber ?? ''}`, details: `${b.canRide ? 'Says it can be ridden.' : 'Says it can’t be ridden.'}${note ? ` ${note}` : ''}`, assetType: 'bike', assetId: bikeUnitId });
  // The bike already had an open report that was less urgent.
  if (severity === 'high' && i.severity !== 'high') await prisma.opsIncident.update({ where: { id: i.id }, data: { severity } });
  return view(f);
}

/** Checked before the file itself is read. */
export async function faultForUpload(userId: string, id: string) {
  const f = await prisma.opsFault.findFirst({ where: { id, userId } });
  if (!f) throw new RiderControlError('Report not found.', 404, 'not_found');
  if (!OPEN.includes(f.status)) throw new RiderControlError('This report is already closed. Send a new one.', 409, 'closed');
  if (f.files.length >= MAX_FILES) throw new RiderControlError('This report already has all the photos and videos it can take.', 409, 'full');
  return f;
}

export async function addFaultFile(fault: Fault, buffer: Buffer) {
  let stored: string;
  try {
    ({ stored } = await uploadPrivateFile(buffer, `faults/${fault.userId}/${fault.id}`, { allowed: ['image', 'video'], maxBytes: FAULT_FILE_MAX_MB * 1024 * 1024, label: 'Photo or video' }));
  } catch (e) {
    if (e instanceof UploadRejectedError) throw new RiderControlError(e.message, 400, 'bad_file');
    throw e;
  }
  try {
    return view(await prisma.opsFault.update({ where: { id: fault.id }, data: { files: { push: stored } } }));
  } catch (e) {
    await deletePrivateFiles([stored]); // nothing points at it
    throw e;
  }
}

// ---------------- Rider: service centres ----------------
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEK = [1, 2, 3, 4, 5, 6, 0]; // a week starts on Monday

/** "Every day", "Mon–Sat", "Mon, Wed, Fri". */
export function daysLabel(open: number[]): string {
  const at = WEEK.flatMap((d, i) => (open.includes(d) ? [i] : []));
  if (at.length === 7) return 'Every day';
  if (at.length > 2 && at.at(-1)! - at[0] === at.length - 1) return `${DAYS[WEEK[at[0]]]}–${DAYS[WEEK[at.at(-1)!]]}`;
  return at.map((i) => DAYS[WEEK[i]]).join(', ');
}

/** Open at this moment, Lagos time. */
export function centreOpen(c: { openDays: number[]; openFrom: string; openTo: string }, now = new Date()): boolean {
  const day = new Date(now.getTime() + 3600_000).getUTCDay(), t = lagosHHMM(now);
  return c.openDays.includes(day) && t >= c.openFrom && t < c.openTo;
}

/** Every listed centre. Distances here are from the bike; the app uses the phone's own position when it can, which never leaves the phone. */
export async function riderCentres(bikeUnitId: string) {
  const [centres, d] = await Promise.all([
    prisma.opsServiceCentre.findMany({ where: { active: true }, orderBy: { name: 'asc' } }),
    prisma.opsDevice.findUnique({ where: { bikeUnitId }, select: { lat: true, lng: true } }),
  ]);
  return {
    centres: centres
      .map((c) => ({
        id: c.id, name: c.name, address: c.address, phone: c.phone, lat: c.lat, lng: c.lng, open: centreOpen(c), hours: `${daysLabel(c.openDays)}, ${c.openFrom} – ${c.openTo}`,
        distanceKm: d?.lat != null && d.lng != null ? Math.round(distanceM(d.lat, d.lng, c.lat, c.lng) / 100) / 10 : null,
      }))
      .sort((a, b) => (a.distanceKm ?? 0) - (b.distanceKm ?? 0)),
  };
}

// ---------------- Admin: faults ----------------
const audit = (userId: string, action: string, resource: string, resourceId: string, details: string) => prisma.auditLog.create({ data: { userId, action, resource, resourceId, details } });

export async function listFaults(status: string) {
  const where = status === 'open' ? { status: { in: OPEN } } : status && status !== 'all' ? { status } : {};
  const [rows, groups] = await Promise.all([
    prisma.opsFault.findMany({ where, orderBy: { createdAt: 'desc' }, take: 200 }),
    prisma.opsFault.groupBy({ by: ['status'], _count: true }),
  ]);
  const units = new Map((await prisma.bikeUnit.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.bikeUnitId))] } }, select: { id: true, chassisNumber: true, bike: { select: { name: true } } } })).map((u) => [u.id, u]));
  const users = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.userId))] } }, select: { id: true, firstName: true, lastName: true, phone: true } })).map((u) => [u.id, u]));
  return {
    counts: Object.fromEntries(groups.map((g) => [g.status, g._count])),
    faults: rows.map((r) => {
      const u = users.get(r.userId), b = units.get(r.bikeUnitId);
      return { ...view(r), chassis: b?.chassisNumber ?? '—', model: b?.bike.name ?? '', rider: u ? `${u.firstName} ${u.lastName ?? ''}`.trim() : null, phone: u?.phone ?? null };
    }),
  };
}

/** Links to the rider's photos and videos. They stop working after 10 minutes. */
export async function faultFiles(id: string) {
  const f = await prisma.opsFault.findUnique({ where: { id }, select: { files: true } });
  if (!f) throw new RiderControlError('Report not found.', 404, 'not_found');
  return { files: await Promise.all(f.files.map(async (x) => ({ video: /\.(mp4|mov)$/.test(x), url: await viewableUrl(x) }))) };
}

const TOLD: Record<string, { title: string; body: string }> = {
  looking: { title: 'We’re looking at your fault report', body: 'DandoEv has your report and is working on it.' },
  fixed: { title: 'Fault fixed', body: 'Your bike is ready to ride. Tell us if anything still feels wrong.' },
  closed: { title: 'Fault report closed', body: '' },
};

export async function faultAction(staffId: string, id: string, b: { action?: unknown; reply?: unknown }) {
  const f = await prisma.opsFault.findUnique({ where: { id } });
  if (!f) throw new RiderControlError('Report not found.', 404, 'not_found');
  if (!OPEN.includes(f.status)) throw new RiderControlError('This report is already closed.', 409, 'closed');
  const to = typeof b.action === 'string' && Object.hasOwn(TOLD, b.action) ? b.action : null;
  if (!to) throw new RiderControlError('Unknown action', 400, 'unknown');
  const reply = text(b.reply, 300);
  if (to === 'closed' && !reply) throw new RiderControlError('Say why. The rider sees this.', 400, 'incomplete');
  const { count } = await prisma.opsFault.updateMany({ where: { id, status: { in: OPEN } }, data: { status: to, reply: reply ?? (to === 'looking' ? f.reply : null), handledBy: staffId } });
  if (!count) throw new RiderControlError('This report is already closed.', 409, 'closed');
  // The bike's incident is done once none of its reports are open.
  if (to !== 'looking' && !(await prisma.opsFault.count({ where: { bikeUnitId: f.bikeUnitId, status: { in: OPEN } } }))) {
    await prisma.opsIncident.updateMany({ where: { kind: 'rider_fault', assetId: f.bikeUnitId, status: { not: 'closed' } }, data: { status: 'closed', closedAt: new Date(), closedBy: staffId } });
  }
  await audit(staffId, `ops_fault_${to}`, 'ops_fault', id, reply ?? what(f));
  await alertRider({ userId: f.userId, kind: 'service', title: TOLD[to].title, body: reply ?? TOLD[to].body, action: 'open_service' });
}

// ---------------- Admin: service centres ----------------
export const listCentres = () => prisma.opsServiceCentre.findMany({ orderBy: [{ active: 'desc' }, { name: 'asc' }] });

export async function saveCentre(staffId: string, id: string | null, b: Record<string, unknown>) {
  const bad = (m: string) => new RiderControlError(m, 400, 'incomplete');
  const name = text(b.name, 80), address = text(b.address, 200);
  if (!name || !address) throw bad('Enter the name and address.');
  // As copied from Google Maps: "6.5095, 3.3711".
  const at = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(String(b.position ?? ''));
  const lat = Number(at?.[1]), lng = Number(at?.[2]);
  if (!at || Math.abs(lat) > 90 || Math.abs(lng) > 180) throw bad('Paste the position from Google Maps, like 6.5095, 3.3711.');
  if (lat < 4 || lat > 14 || lng < 2 || lng > 15) throw bad('That position isn’t in Nigeria. The first number is latitude, the second is longitude.');
  const openFrom = String(b.openFrom ?? ''), openTo = String(b.openTo ?? '');
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!time.test(openFrom) || !time.test(openTo) || openFrom >= openTo) throw bad('Closing time must be after opening time.');
  const openDays = [...new Set(Array.isArray(b.openDays) ? b.openDays : [])].filter((d): d is number => WEEK.includes(d as number));
  if (!openDays.length) throw bad('Choose the days it opens.');
  const phone = text(b.phone, 20);
  if (phone && !/^\+?[\d\s()-]{7,20}$/.test(phone)) throw bad('Check the phone number.');
  const data = { name, address, phone, lat, lng, openFrom, openTo, openDays, active: b.active !== false };
  if (id && !(await prisma.opsServiceCentre.count({ where: { id } }))) throw new RiderControlError('Service centre not found.', 404, 'not_found');
  const c = id ? await prisma.opsServiceCentre.update({ where: { id }, data }) : await prisma.opsServiceCentre.create({ data });
  await audit(staffId, id ? 'ops_centre_updated' : 'ops_centre_added', 'ops_service_centre', c.id, `${name}${data.active ? '' : ' (hidden from riders)'}`);
  return c;
}
