// ============================================================
// Emergency help in the Rider app.
//  - "Send for help": texts every super admin and the rider's emergency contact with where they
//    are, and opens a high incident in Operations.
//  - A fall while riding: the rider is asked "Are you OK?". No answer in FALL_WAIT_MS and the
//    same help goes out by itself.
// This never replaces 112: the app always shows that first.
// ============================================================
import prisma from '../prisma';
import logger from '../logger';
import { sendSms } from '../termii';
import { normalizeNigerianPhone } from '../phone-verification';
import { openIncident } from './common';
import { alertRider } from './rider-push';
import { openTrip } from './trips';
import { RiderControlError } from './rider-control';

export const FALL_WAIT_MS = 90_000;
/** Asking for help twice in a row is one emergency, and one text. */
const SAME_EMERGENCY_MS = 30 * 60_000;
const OPEN = ['asking', 'active'];

/** Was the bike being ridden just now? A parked bike knocked over isn't a rider down. */
export function ridingJustNow(
  d: { locked: boolean | null; speedKmh: number | null; speedAt: Date | null; stoppedSince: Date | null },
  tripTopKmh: number | null, now = Date.now(),
): boolean {
  if (d.locked || (tripTopKmh ?? 0) < 5 || !d.speedAt || now - d.speedAt.getTime() > 3 * 60_000) return false;
  return !!d.speedKmh || (!!d.stoppedSince && now - d.stoppedSince.getTime() < 2 * 60_000);
}

const lagosTime = (d: Date) => new Date(d.getTime() + 3600_000).toISOString().slice(11, 16);
export const mapLink = (lat: number, lng: number) => `https://maps.google.com/?q=${lat.toFixed(5)},${lng.toFixed(5)}`;

/** Plain ASCII and short: SMS is charged by length, and accents cut each part to 70 letters. */
export function helpText(o: { name: string; phone: string | null; source: string; lat: number | null; lng: number | null; at: Date }): string {
  const what = o.source === 'fall' ? `${o.name}'s DandoEv bike fell while riding and they have not answered.` : `${o.name} asked for help from the DandoEv app.`;
  const where = o.lat != null && o.lng != null ? ` Location at ${lagosTime(o.at)}: ${mapLink(o.lat, o.lng)}` : ' Location not known.';
  return `${what}${where}${o.phone ? ` Call them: ${o.phone}.` : ''} Emergency: 112.`;
}

const openOne = (userId: string) =>
  prisma.opsEmergency.findFirst({ where: { userId, status: { in: OPEN }, createdAt: { gte: new Date(Date.now() - 24 * 3600_000) } }, orderBy: { createdAt: 'desc' } });

const brief = (e: { id: string; source: string; status: string; createdAt: Date; contactToldAt: Date | null; adminToldAt: Date | null } | null) =>
  e && { id: e.id, source: e.source, status: e.status, at: e.createdAt.toISOString(), contactTold: !!e.contactToldAt, teamTold: !!e.adminToldAt };

/** For the dashboard: is something open right now? */
export const riderEmergencyBrief = async (userId: string) => brief(await openOne(userId));

export async function riderEmergency(userId: string) {
  const [s, e] = await Promise.all([prisma.opsRiderSafety.findUnique({ where: { userId } }), openOne(userId)]);
  return { contact: s ? { name: s.contactName, phone: s.contactPhone } : null, tellOnFall: s?.tellOnFall ?? true, open: brief(e) };
}

export async function saveContact(userId: string, b: { name?: unknown; phone?: unknown; tellOnFall?: unknown }) {
  const name = String(b.name ?? '').trim().slice(0, 60);
  const phone = normalizeNigerianPhone(String(b.phone ?? ''));
  if (name.length < 2) throw new RiderControlError('Enter your contact’s name.', 400, 'invalid');
  if (!phone) throw new RiderControlError('Enter a Nigerian mobile number, like 0803 000 0000.', 400, 'invalid');
  const me = await prisma.user.findUnique({ where: { id: userId }, select: { phone: true } });
  if (me?.phone && normalizeNigerianPhone(me.phone) === phone) throw new RiderControlError('That’s your own number. Choose someone else.', 400, 'own_number');
  const data = { contactName: name, contactPhone: phone, tellOnFall: b.tellOnFall !== false };
  await prisma.opsRiderSafety.upsert({ where: { userId }, create: { userId, ...data }, update: data });
}

export const removeContact = (userId: string) => prisma.opsRiderSafety.deleteMany({ where: { userId } });

type Emergency = NonNullable<Awaited<ReturnType<typeof openOne>>>;

/** Super admins who can be texted. Suspended accounts and ones with no phone are left out. */
async function adminPhones(): Promise<string[]> {
  const admins = await prisma.user.findMany({ where: { role: 'super_admin', customerStatus: { not: 'suspended' } }, select: { phone: true } });
  return [...new Set(admins.flatMap((a) => (a.phone?.trim() ? [a.phone.trim()] : [])))];
}

/** Texts all of them; how many got it. One bad number doesn't stop the others. */
async function textAdmins(message: string): Promise<{ sent: number; of: number }> {
  const phones = await adminPhones();
  const results = await Promise.all(phones.map((p) => sendSms(p, message).catch(() => null)));
  return { sent: results.filter(Boolean).length, of: phones.length };
}

/**
 * Opens the incident first, then texts the admins and the contact, so a text that fails never
 * hides it from staff. Safe to call again: whoever was already told isn't texted twice.
 */
async function sendHelp(e: Emergency) {
  const [user, safety, unit] = await Promise.all([
    prisma.user.findUnique({ where: { id: e.userId }, select: { firstName: true, lastName: true, phone: true } }),
    prisma.opsRiderSafety.findUnique({ where: { userId: e.userId } }),
    prisma.bikeUnit.findUnique({ where: { id: e.bikeUnitId }, select: { chassisNumber: true } }),
  ]);
  const name = `${user?.firstName ?? ''} ${user?.lastName ?? ''}`.trim() || 'A rider';
  const incident = (told: string) => openIncident({
    severity: 'high', kind: 'rider_emergency', assetType: 'emergency', assetId: e.id,
    title: `${e.source === 'fall' ? 'Fall, no answer' : 'Rider asked for help'}: ${name}`,
    details: [`Rider ${user?.phone ?? 'no phone'}`, `bike ${unit?.chassisNumber ?? '—'}`, e.lat != null && e.lng != null ? mapLink(e.lat, e.lng) : 'location not known', told].join(' · '),
  });
  await incident('sending texts');
  const text = helpText({ name, phone: user?.phone ?? null, source: e.source, lat: e.lat, lng: e.lng, at: e.createdAt });

  const tellAdmins = async () => {
    if (e.adminToldAt) return 'admins texted';
    const { sent, of } = await textAdmins(`${text} Bike ${unit?.chassisNumber ?? 'unknown'}.`);
    if (sent) await prisma.opsEmergency.update({ where: { id: e.id }, data: { adminToldAt: new Date() } });
    return of === 0 ? 'no admin texted: no super admin has a phone number' : sent === of ? 'admins texted' : `${sent} of ${of} admins texted`;
  };
  const tellContact = async () => {
    if (!safety) return 'no emergency contact saved';
    const who = `${safety.contactName} ${safety.contactPhone}`;
    if (e.contactToldAt) return `contact texted: ${who}`;
    if (e.source === 'fall' && !safety.tellOnFall) return `contact not texted (rider's choice for falls): ${who}`;
    const sent = await sendSms(safety.contactPhone, text).catch(() => null);
    if (sent) await prisma.opsEmergency.update({ where: { id: e.id }, data: { contactToldAt: new Date() } });
    return sent ? `contact texted: ${who}` : `could NOT text their contact ${who}: call them`;
  };
  await incident((await Promise.all([tellAdmins(), tellContact()])).join(' · '));
}

const okCoord = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max ? v : null);

/** POST /emergency { lat?, lng? }: the rider asks for help. The phone's position, or else the bike's. */
export async function askForHelp(userId: string, bikeUnitId: string, b: { lat?: unknown; lng?: unknown }) {
  let lat = okCoord(b.lat, 90), lng = okCoord(b.lng, 180);
  if (lat == null || lng == null) {
    const d = await prisma.opsDevice.findUnique({ where: { bikeUnitId }, select: { lat: true, lng: true } });
    lat = d?.lat ?? null; lng = d?.lng ?? null;
  }
  const now = await openOne(userId);
  if (now?.status === 'asking') {
    const mine = await prisma.opsEmergency.updateMany({ where: { id: now.id, status: 'asking' }, data: { status: 'active', source: 'sos', lat, lng } });
    if (mine.count) await sendHelp({ ...now, status: 'active', source: 'sos', lat, lng });
  } else if (now && Date.now() - now.createdAt.getTime() < SAME_EMERGENCY_MS) {
    // Same emergency. Try again only for whoever hasn't been told.
    if (!now.contactToldAt || !now.adminToldAt) await sendHelp({ ...now, lat, lng });
  } else {
    await sendHelp(await prisma.opsEmergency.create({ data: { userId, bikeUnitId, source: 'sos', status: 'active', lat, lng } }));
  }
  return riderEmergency(userId);
}

/** POST /emergency/safe: "I'm OK". Anyone already told hears that too. */
export async function sayImOk(userId: string) {
  const open = await prisma.opsEmergency.findMany({ where: { userId, status: { in: OPEN } } });
  const closed = await prisma.opsEmergency.updateMany({ where: { userId, status: { in: OPEN } }, data: { status: 'closed', closedAt: new Date() } });
  if (closed.count) {
    for (const e of open.filter((x) => x.status === 'active')) {
      const i = await prisma.opsIncident.findFirst({ where: { kind: 'rider_emergency', assetId: e.id, status: { not: 'closed' } } });
      if (i) await prisma.opsIncident.update({ where: { id: i.id }, data: { details: `Rider says they are OK (${lagosTime(new Date())}). ${i.details ?? ''}` } });
    }
    const contactTold = open.some((e) => e.contactToldAt), adminTold = open.some((e) => e.adminToldAt);
    if (contactTold || adminTold) {
      const [user, safety] = await Promise.all([prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true } }), prisma.opsRiderSafety.findUnique({ where: { userId } })]);
      const ok = (name?: string) => `${name?.trim() || 'The rider'} says they are OK now. DandoEv`;
      await Promise.all([
        contactTold && safety && sendSms(safety.contactPhone, ok(user?.firstName)).catch(() => null),
        adminTold && textAdmins(ok(`${user?.firstName ?? ''} ${user?.lastName ?? ''}`)),
      ]);
    }
  }
  return riderEmergency(userId);
}

/** The bike reported a fall. Asks the rider only if they were riding; returns whether it asked. */
export async function onFall(deviceId: string, bikeUnitId: string, userId: string): Promise<boolean> {
  const [d, trip, open] = await Promise.all([prisma.opsDevice.findUnique({ where: { id: deviceId } }), openTrip(bikeUnitId), openOne(userId)]);
  if (!d || !ridingJustNow(d, trip?.maxKmh ?? null)) return false;
  if (open) return true; // already asking, or help is on the way
  await prisma.opsEmergency.create({ data: { userId, bikeUnitId, source: 'fall', status: 'asking', lat: d.lat, lng: d.lng } });
  await alertRider({ userId, kind: 'security', title: 'Are you OK?', body: 'Your bike fell over. Open the app and tap "I’m OK", or we’ll send for help in about 2 minutes. Emergency: 112.', action: 'open_emergency' });
  return true;
}

/** Falls nobody answered: send for help. Each is claimed first, so it goes out once. */
export async function sweepFalls(now = Date.now()) {
  const waiting = await prisma.opsEmergency.findMany({ where: { status: 'asking', createdAt: { lt: new Date(now - FALL_WAIT_MS) } } });
  for (const e of waiting) {
    const mine = await prisma.opsEmergency.updateMany({ where: { id: e.id, status: 'asking' }, data: { status: 'active' } });
    if (!mine.count) continue;
    await sendHelp({ ...e, status: 'active' }).catch((err) => logger.error({ error: (err as Error).message, emergencyId: e.id }, 'Emergency help failed'));
  }
}
