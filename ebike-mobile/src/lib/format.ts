/** Formatting helpers. Amounts are whole naira with thousands separators. */

export function naira(value: number | string | null | undefined, opts: { kobo?: boolean } = {}): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '₦0';
  const abs = Math.abs(n);
  const fixed = opts.kobo ? abs.toFixed(2) : Math.round(abs).toString();
  const [whole, frac] = fixed.split('.');
  const withCommas = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return `${n < 0 && Number(fixed) !== 0 ? '−' : ''}₦${withCommas}${frac ? `.${frac}` : ''}`;
}

/** Splits an amount into its whole part and ".00" so the kobo can be styled quieter. */
export function nairaParts(value: number | string | null | undefined): [string, string] {
  const full = naira(value, { kobo: true });
  const i = full.lastIndexOf('.');
  return [full.slice(0, i), full.slice(i)];
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const toDate = (d: string | Date) => (d instanceof Date ? d : new Date(d));

/** "Fri, 4 Dec" */
export function shortDate(d: string | Date): string {
  const x = toDate(d);
  return `${DAYS[x.getDay()]}, ${x.getDate()} ${MONTHS[x.getMonth()]}`;
}

/** "Friday, 4 December" */
export function longDate(d: string | Date): string {
  const x = toDate(d);
  return `${DAYS_LONG[x.getDay()]}, ${x.getDate()} ${MONTHS_LONG[x.getMonth()]}`;
}

/** "4 Dec 2026" */
export function dayMonthYear(d: string | Date): string {
  const x = toDate(d);
  return `${x.getDate()} ${MONTHS[x.getMonth()]} ${x.getFullYear()}`;
}

/** "December 2026" */
export function monthYear(d: string | Date): string {
  const x = toDate(d);
  return `${MONTHS_LONG[x.getMonth()]} ${x.getFullYear()}`;
}

/** "9:02 am" */
export function time(d: string | Date): string {
  const x = toDate(d);
  let h = x.getHours();
  const m = x.getMinutes().toString().padStart(2, '0');
  const ampm = h >= 12 ? 'pm' : 'am';
  h = h % 12 || 12;
  return `${h}:${m} ${ampm}`;
}

/** Whole days from today to the date (negative when in the past). */
export function daysFromToday(d: string | Date): number {
  const x = toDate(d);
  const a = new Date(); a.setHours(0, 0, 0, 0);
  const b = new Date(x); b.setHours(0, 0, 0, 0);
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

export function greeting(now = new Date()): string {
  const h = now.getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

export function initials(name: string | null | undefined): string {
  if (!name) return '';
  return name.trim().split(/\s+/).slice(0, 2).map(p => p[0]?.toUpperCase() ?? '').join('');
}
