// ============================================================
// What the admin's figures count, in one place, so every page gives the same number.
// ============================================================

/** Accounts that weren't deleted. Deleted ones stay as anonymised records; they aren't customers any more. */
export const LIVE_USER = { NOT: { email: { endsWith: '@deleted.invalid' } } };

/** Plans whose bike is with the customer and isn't paid off. One in default is still running: they still pay. */
export const RUNNING_LOANS = ['active', 'defaulted'] as const;

/** Midnight at the start of today in Lagos (UTC+1). A payment due before this is late. */
export function startOfLagosToday(now = new Date()): Date {
  const lagos = new Date(now.getTime() + 3600_000);
  lagos.setUTCHours(0, 0, 0, 0);
  return new Date(lagos.getTime() - 3600_000);
}

/** The month a moment falls in, in Lagos: "2026-12". */
export const lagosMonth = (d: Date) => new Date(d.getTime() + 3600_000).toISOString().slice(0, 7);

/** The last `count` months up to now, oldest first, and the moment the first one starts. */
export function lastMonths(count: number, now = new Date()): { since: Date; months: { key: string; month: string }[] } {
  const lagos = new Date(now.getTime() + 3600_000);
  const first = (i: number) => new Date(Date.UTC(lagos.getUTCFullYear(), lagos.getUTCMonth() - (count - 1) + i, 1));
  return {
    since: new Date(first(0).getTime() - 3600_000),
    months: Array.from({ length: count }, (_, i) => ({
      key: first(i).toISOString().slice(0, 7),
      month: first(i).toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' }),
    })),
  };
}

/** Money that came in from outside: not payouts, and not a customer spending their wallet (counted when they topped up). */
export const isMoneyIn = (t: { provider: string; metadata: unknown }) =>
  t.provider !== 'wallet' && (t.metadata as { kind?: string } | null)?.kind !== 'payout';

/** What is still unpaid on a payment, late fee included. */
export const stillOwed = (r: { amount: unknown; amountPaid: unknown; lateFee: unknown }) =>
  Math.max(0, Math.round((Number(r.amount) + Number(r.lateFee ?? 0) - Number(r.amountPaid ?? 0)) * 100) / 100);

/** The status staff see for a customer, from their plans (the stored one isn't updated when a plan starts). */
export function customerStatusNow(stored: string, loans: { status: string }[]): string {
  if (stored === 'suspended') return stored;
  if (loans.some((l) => l.status === 'defaulted')) return 'defaulted';
  if (loans.some((l) => l.status === 'active')) return 'active_bnpl';
  return stored;
}

/** Of the applications Mono gave an answer on, how many passed. One passing bank account is enough, as in credit-check.ts. */
export function monoPassRate(checks: { loanId: string; canAfford: boolean | null }[]): { percent: number | null; passed: number; checked: number } {
  const answered = checks.filter((c) => c.canAfford !== null);
  const checked = new Set(answered.map((c) => c.loanId)).size;
  const passed = new Set(answered.filter((c) => c.canAfford).map((c) => c.loanId)).size;
  return { percent: checked ? Math.round((passed / checked) * 100) : null, passed, checked };
}
