// Transaction charges on money moving through Paystack (Admin → Loan & Charges Settings → Transaction charges).
//
// The customer pays Paystack's own fee times a multiplier (default 2): DandoEv passes Paystack's
// fee on and keeps the rest, so moving money never costs DandoEv. Example: a withdrawal Paystack
// charges ₦50 for costs the customer ₦100; ₦50 goes to Paystack, ₦50 stays with DandoEv.
//
//   card top-up      customer pays amount + charge; the wallet gets the full amount
//   bank transfer in a fixed charge for each range of amount (admin-set; same charge for anyone
//                    in the range), added on top: to get ₦10,000 the customer is told to send
//                    ₦10,200. It comes off what arrives; the wallet gets the rest
//                    (see transferInChargeOnArrival for how an arrival is matched to its range)
//   withdrawal       the charge comes off the wallet on top; the bank gets the full amount
//                    (if the wallet can't cover both, the charge comes out of the amount sent)
//
// Paystack's Nigerian price list (Dec 2026), editable in the settings in case it changes.
import { z } from 'zod';
import prisma from './prisma';

const KEY = 'transaction_fees';

export const feeSettingsSchema = z.object({
  enabled: z.boolean(),
  /** Customer charge = Paystack's fee × this. 2 = pass the fee on and keep the same again. */
  multiplier: z.number().min(1).max(5),
  /** Card: percent of the amount, plus a flat fee from a threshold, capped. */
  cardPercent: z.number().min(0).max(10),
  cardFlat: z.number().min(0).max(1000),
  cardFlatFrom: z.number().min(0).max(1_000_000),
  cardCap: z.number().min(0).max(100_000),
  /** Bank transfer into a customer's account number: Paystack's percent, capped. */
  transferInPercent: z.number().min(0).max(10),
  transferInCap: z.number().min(0).max(100_000),
  /**
   * What the customer pays on a bank transfer in, by range of the amount they want in the wallet:
   * up to `upTo` naira (null: everything above the last range). Ranges go up, charges never go down.
   */
  transferInBands: z.array(z.object({ upTo: z.number().int().positive().max(100_000_000).nullable(), charge: z.number().min(0).max(100_000) }))
    .min(1).max(12)
    .refine((b) => b[b.length - 1].upTo === null && b.slice(0, -1).every((x) => x.upTo !== null), 'The last range must be "and above", and only the last.')
    .refine((b) => b.every((x, i) => i === 0 || ((b[i - 1].upTo ?? Infinity) < (x.upTo ?? Infinity) && b[i - 1].charge <= x.charge)), 'Ranges must go up, and a higher range can’t cost less.'),
  /** Transfers out to a bank, by amount. */
  payoutUpTo5k: z.number().min(0).max(1000),
  payoutUpTo50k: z.number().min(0).max(1000),
  payoutAbove50k: z.number().min(0).max(1000),
});
export type FeeSettings = z.infer<typeof feeSettingsSchema>;

export const DEFAULT_FEES: FeeSettings = {
  enabled: true,
  multiplier: 2,
  cardPercent: 1.5,
  cardFlat: 100,
  cardFlatFrom: 2500,
  cardCap: 2000,
  transferInPercent: 1,
  transferInCap: 300,
  // Paystack's fee at the top of each range × 2, so a transfer never costs DandoEv.
  transferInBands: [
    { upTo: 1000, charge: 20 },
    { upTo: 5000, charge: 100 },
    { upTo: 10_000, charge: 200 },
    { upTo: 20_000, charge: 400 },
    { upTo: null, charge: 600 },
  ],
  payoutUpTo5k: 10,
  payoutUpTo50k: 25,
  payoutAbove50k: 50,
};

export async function getFeeSettings(): Promise<FeeSettings> {
  const row = await prisma.systemConfig.findUnique({ where: { key: KEY } }).catch(() => null);
  if (!row) return DEFAULT_FEES;
  try {
    const parsed = feeSettingsSchema.partial().safeParse(JSON.parse(row.value));
    return parsed.success ? { ...DEFAULT_FEES, ...parsed.data } : DEFAULT_FEES;
  } catch {
    return DEFAULT_FEES;
  }
}

export async function saveFeeSettings(s: FeeSettings): Promise<FeeSettings> {
  const value = JSON.stringify(feeSettingsSchema.parse(s));
  await prisma.systemConfig.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
  return s;
}

export type FeeKind = 'card' | 'transfer_in' | 'payout';

/** What Paystack takes for moving `amount` naira this way. */
export function paystackFee(kind: FeeKind, amount: number, s: FeeSettings = DEFAULT_FEES): number {
  if (!(amount > 0)) return 0;
  if (kind === 'card') {
    const fee = (amount * s.cardPercent) / 100 + (amount >= s.cardFlatFrom ? s.cardFlat : 0);
    return Math.min(Math.ceil(fee), s.cardCap);
  }
  if (kind === 'transfer_in') return Math.min(Math.ceil((amount * s.transferInPercent) / 100), s.transferInCap);
  return amount <= 5000 ? s.payoutUpTo5k : amount <= 50_000 ? s.payoutUpTo50k : s.payoutAbove50k;
}

/** The charge to the customer, and how it splits between Paystack and DandoEv. */
export function quoteFee(kind: FeeKind, amount: number, s: FeeSettings = DEFAULT_FEES) {
  if (!s.enabled) return { charge: 0, paystack: 0, dandoev: 0 };
  const paystack = paystackFee(kind, amount, s);
  const charge = kind === 'transfer_in' ? transferInChargeOnArrival(amount, s) : Math.ceil(paystack * s.multiplier);
  return { charge, paystack, dandoev: charge - paystack };
}

export async function feeFor(kind: FeeKind, amount: number) {
  return quoteFee(kind, amount, await getFeeSettings());
}

/** The range a wallet amount falls in, with where it starts. */
function bandFor(want: number, s: FeeSettings) {
  const bands = s.transferInBands;
  const i = bands.findIndex((b) => b.upTo === null || want <= b.upTo);
  return bands[i < 0 ? bands.length - 1 : i];
}

/**
 * Bank transfer in, charge on top: the charge for the range the wallet amount falls in, and
 * what to send. E.g. ₦10,000 (range ₦5,001–₦10,000, ₦200): send ₦10,200.
 */
export function sendForTransferIn(want: number, s: FeeSettings = DEFAULT_FEES): { send: number; charge: number } {
  if (!(want > 0)) return { send: 0, charge: 0 };
  const w = Math.ceil(want);
  const charge = s.enabled ? bandFor(w, s).charge : 0;
  return { send: w + charge, charge };
}

/**
 * The charge on a transfer that arrived: the range whose start + charge it reaches, so whoever
 * sent what the app told them (amount + charge) gets exactly the amount they wanted. ₦10,200
 * arriving is ₦10,000 + ₦200, not ₦10,200 in the next range. An amount between ranges pays the
 * lower charge. Never more than what arrived.
 */
export function transferInChargeOnArrival(arrived: number, s: FeeSettings = DEFAULT_FEES): number {
  if (!s.enabled || !(arrived > 0)) return 0;
  const bands = s.transferInBands;
  let charge = bands[0].charge;
  bands.forEach((b, i) => {
    const from = i === 0 ? 0 : (bands[i - 1].upTo ?? 0) + 1;
    if (from + b.charge <= arrived) charge = b.charge;
  });
  return Math.min(charge, arrived);
}

/** The ranges as customers see them: "₦1,001 – ₦5,000: ₦100". */
export function transferInRanges(s: FeeSettings = DEFAULT_FEES) {
  return s.transferInBands.map((b, i) => ({ from: i === 0 ? 1 : (s.transferInBands[i - 1].upTo ?? 0) + 1, upTo: b.upTo, charge: s.enabled ? b.charge : 0 }));
}
