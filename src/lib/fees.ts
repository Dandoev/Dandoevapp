// Transaction charges on money moving through Paystack (Admin → Money → Transaction charges).
//
// The customer pays Paystack's own fee times a multiplier (default 2): DandoEV passes Paystack's
// fee on and keeps the rest, so moving money never costs DandoEV. Example: a withdrawal Paystack
// charges ₦50 for costs the customer ₦100; ₦50 goes to Paystack, ₦50 stays with DandoEV.
//
//   card top-up      customer pays amount + charge; the wallet gets the full amount
//   bank transfer in the charge comes off what arrives; the wallet gets the rest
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
  /** Bank transfer into a customer's account number: percent, capped. */
  transferInPercent: z.number().min(0).max(10),
  transferInCap: z.number().min(0).max(100_000),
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

/** The charge to the customer, and how it splits between Paystack and DandoEV. */
export function quoteFee(kind: FeeKind, amount: number, s: FeeSettings = DEFAULT_FEES) {
  if (!s.enabled) return { charge: 0, paystack: 0, dandoev: 0 };
  const paystack = paystackFee(kind, amount, s);
  const charge = Math.ceil(paystack * s.multiplier);
  return { charge, paystack, dandoev: charge - paystack };
}

export async function feeFor(kind: FeeKind, amount: number) {
  return quoteFee(kind, amount, await getFeeSettings());
}
