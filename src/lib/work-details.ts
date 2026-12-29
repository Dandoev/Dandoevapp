// ============================================================
// What kind of work a rider does, and where ("Ikeja", "Lekki", or "Haul rider")
// Riders tick areas from this list, so staff see one spelling for each place. An area
// that isn't listed can be typed. The app gets both lists from the server, so changing
// them here doesn't need a new app version.
// ============================================================

/** Saved in users.employmentStatus. */
export const WORK_TYPES: { name: string; hint: string }[] = [
  { name: 'Logistics rider', hint: 'You ride full time: riding or delivering is your main work' },
  { name: 'Employee', hint: 'You work for a company and also ride' },
  { name: 'Self-employed', hint: 'You work for yourself and also ride' },
  { name: 'Business owner', hint: 'You run a business and also ride' },
];

export const isWorkType = (v: unknown): v is string => WORK_TYPES.some((t) => t.name === v);

/** A rider with no particular area. Chosen on its own, instead of areas. */
export const HAUL_RIDER = 'Haul rider';
export const HAUL_RIDER_HINT = 'No particular area: you ride everywhere';
export const MAX_WORK_AREAS = 10;

export const WORK_AREAS = [
  'Abule Egba', 'Agege', 'Ajah', 'Ajegunle', 'Alimosho', 'Amuwo Odofin', 'Apapa', 'Badagry', 'Bariga', 'Berger',
  'Ebute Metta', 'Egbeda', 'Ejigbo', 'Epe', 'Festac', 'Gbagada', 'Ibeju-Lekki', 'Iju', 'Ikeja', 'Ikorodu',
  'Ikotun', 'Ikoyi', 'Ilupeju', 'Ipaja', 'Isolo', 'Ketu', 'Lagos Island', 'Lekki', 'Magodo', 'Maryland',
  'Mile 2', 'Mushin', 'Ogba', 'Ogudu', 'Ojo', 'Ojodu', 'Ojota', 'Okota', 'Oshodi', 'Sangotedo',
  'Satellite Town', 'Shomolu', 'Surulere', 'Victoria Island', 'Yaba',
];

const key = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const KNOWN = new Map([HAUL_RIDER, ...WORK_AREAS].map((a) => [key(a), a]));

type CompanyRow = { status: string; expiresAt: Date | null; platform: { name: string } };

/** The company to show as the rider's own: the newest one verified or being reviewed, else the newest sent. Rows are newest first. */
export function currentCompany(rows: CompanyRow[], now = new Date()): { name: string; status: string } | null {
  const good = rows.find((r) => r.status === 'pending' || (r.status === 'verified' && (!r.expiresAt || r.expiresAt > now)));
  const row = good ?? rows[0];
  return row ? { name: row.platform.name, status: row.status } : null;
}

export type WorkAreasResult = { areas: string[]; error?: undefined } | { areas?: undefined; error: string };

/** Tidy and check the areas sent by the app or website. */
export function cleanWorkAreas(input: unknown): WorkAreasResult {
  if (!Array.isArray(input)) return { error: 'Choose your operational area.' };
  const chosen = new Map<string, string>();
  for (const raw of input) {
    if (typeof raw !== 'string') return { error: 'Choose your operational area.' };
    const name = raw.trim().replace(/\s+/g, ' ');
    if (!name) continue;
    const known = KNOWN.get(key(name));
    if (!known && (name.length < 2 || name.length > 40 || !/^[\p{L}\p{M}\p{N} .,'’/()-]+$/u.test(name) || !/\p{L}/u.test(name))) {
      return { error: `Check the area "${name.slice(0, 40)}". Use letters and numbers only.` };
    }
    // "gbagada phase 2" -> "Gbagada Phase 2"
    const area = known ?? name.replace(/(^|[\s(/-])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase());
    if (!chosen.has(key(area))) chosen.set(key(area), area);
  }
  const areas = [...chosen.values()];
  if (!areas.length) return { error: 'Choose at least one operational area.' };
  if (areas.includes(HAUL_RIDER)) return { areas: [HAUL_RIDER] };
  if (areas.length > MAX_WORK_AREAS) return { error: `Choose up to ${MAX_WORK_AREAS} areas, or "${HAUL_RIDER}".` };
  return { areas };
}
