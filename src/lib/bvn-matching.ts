// ============================================================
// Compare the identity on a BVN record with what the customer gave us.
// Deliberately conservative: anything uncertain goes to a person for review.
// ============================================================

function nameTokens(...parts: (string | null | undefined)[]): string[] {
  return parts
    .filter((p): p is string => !!p)
    .join(' ')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // strip accents
    .replace(/[^a-z\s-]/g, ' ')
    .split(/[\s-]+/)
    .filter((t) => t.length > 1);
}

/**
 * True when the customer's first and last names both appear in the BVN name
 * (first, middle or last, in any order — Nigerian names are often recorded in a different order).
 */
export function namesMatch(
  profile: { firstName: string; lastName: string },
  bvn: { first_name?: string; middle_name?: string; last_name?: string }
): boolean {
  const bvnTokens = new Set(nameTokens(bvn.first_name, bvn.middle_name, bvn.last_name));
  const first = nameTokens(profile.firstName);
  const last = nameTokens(profile.lastName);
  if (bvnTokens.size === 0 || first.length === 0 || last.length === 0) return false;
  return first.some((t) => bvnTokens.has(t)) && last.some((t) => bvnTokens.has(t));
}

const MONTHS: Record<string, string> = {
  jan: '01', feb: '02', mar: '03', apr: '04', may: '05', jun: '06',
  jul: '07', aug: '08', sep: '09', oct: '10', nov: '11', dec: '12',
};

/** Normalise a date of birth to YYYY-MM-DD. Returns null when the format is not recognised. */
export function normalizeDob(value: string | null | undefined): string | null {
  if (!value) return null;
  const v = value.trim();
  let m = v.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/); // 1990-01-15 (also ISO timestamps)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
  m = v.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/); // 15/01/1990 or 15-01-1990 (day first, Nigerian convention)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  m = v.match(/^(\d{1,2})[\s/-]([A-Za-z]{3})[A-Za-z]*[\s/-](\d{4})$/); // 15-Jan-1990
  if (m && MONTHS[m[2].toLowerCase()]) return `${m[3]}-${MONTHS[m[2].toLowerCase()]}-${m[1].padStart(2, '0')}`;
  return null;
}

/** Mono may send watch_listed as a boolean or a string like "NO"/"YES". */
export function isWatchListed(value: string | boolean | null | undefined): boolean {
  if (typeof value === 'boolean') return value;
  return typeof value === 'string' && ['yes', 'true', 'y', '1'].includes(value.trim().toLowerCase());
}
