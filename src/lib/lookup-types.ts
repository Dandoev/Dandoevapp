// ============================================================
// Admin → Lookup: the kinds of check, shared by the screen and the server.
// ============================================================

export const LOOKUP_TYPES = ['cac', 'bvn', 'account', 'nin', 'drivers_licence', 'passport', 'tin', 'watchlist'] as const;
export type LookupType = (typeof LOOKUP_TYPES)[number];

export const LOOKUP_LABEL: Record<LookupType, string> = {
  cac: 'CAC', bvn: 'BVN', account: 'Account', nin: 'NIN', drivers_licence: "Driver's licence", passport: 'Passport', tin: 'TIN', watchlist: 'Watchlist',
};

export const LOOKUP_ABOUT: Record<LookupType, string> = {
  cac: 'Company details, directors and shareholders',
  bvn: 'Identity on a BVN, with a code sent to its owner',
  account: 'Name on a bank account',
  nin: 'Identity details from a NIN or virtual NIN',
  drivers_licence: 'Details of the licence holder',
  passport: 'Details of the passport holder',
  tin: 'Taxpayer details from a TIN or CAC number',
  watchlist: 'Screen a person or company against watchlists',
};

/** successful | not_found | failed | processing (waiting for Mono) | awaiting_code (BVN: needs the owner's code) | expired | review */
export type LookupStatus = 'successful' | 'not_found' | 'failed' | 'processing' | 'awaiting_code' | 'expired' | 'review';

/** CAC registration kinds, and what Mono calls them in "classification". */
export const CAC_KINDS = ['RC', 'BN', 'IT', 'LLP', 'LP'] as const;
export type CacKind = (typeof CAC_KINDS)[number];
export const CAC_KIND_HINT: Record<CacKind, string> = {
  RC: 'RC numbers are for limited companies.',
  BN: 'BN numbers are for business names.',
  IT: 'IT numbers are for incorporated trustees (churches, mosques, NGOs).',
  LLP: 'LLP numbers are for limited liability partnerships.',
  LP: 'LP numbers are for limited partnerships.',
};

export interface LookupRow {
  id: string;
  /** staff = run from this page; customer = the customer's own BVN check in the app. */
  source: 'staff' | 'customer';
  type: LookupType;
  status: LookupStatus;
  name: string | null;
  /** Masked: only the last 4 characters. */
  number: string | null;
  summary: string | null;
  by: string | null;
  createdAt: string;
}

export interface LookupDetail extends LookupRow {
  input: Record<string, string>;
  result: Record<string, unknown> | null;
  message: string | null;
  reason: string | null;
  warning: string | null;
  /** A PDF Mono can make for this lookup. */
  report: string | null;
}
