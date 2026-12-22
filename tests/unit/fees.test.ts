import { describe, it, expect } from 'vitest';
import { DEFAULT_FEES, feeSettingsSchema, paystackFee, quoteFee, sendForTransferIn, transferInChargeOnArrival, transferInRanges } from '@/lib/fees';

describe('transaction charges', () => {
  it("customer pays double Paystack's fee and DandoEV keeps the difference", () => {
    expect(quoteFee('payout', 5000)).toEqual({ charge: 20, paystack: 10, dandoev: 10 });
    expect(quoteFee('payout', 20_000)).toEqual({ charge: 50, paystack: 25, dandoev: 25 });
    expect(quoteFee('payout', 100_000)).toEqual({ charge: 100, paystack: 50, dandoev: 50 });
  });

  it("follows Paystack's card price list: 1.5%, + ₦100 from ₦2,500, capped at ₦2,000", () => {
    expect(paystackFee('card', 1000)).toBe(15);
    expect(paystackFee('card', 5000)).toBe(175);
    expect(paystackFee('card', 500_000)).toBe(2000);
  });

  it('bank transfers in: 1%, capped at ₦300', () => {
    expect(paystackFee('transfer_in', 5000)).toBe(50);
    expect(paystackFee('transfer_in', 100_000)).toBe(300);
  });

  it('charges nothing when switched off, and follows the multiplier', () => {
    expect(quoteFee('payout', 5000, { ...DEFAULT_FEES, enabled: false })).toEqual({ charge: 0, paystack: 0, dandoev: 0 });
    expect(quoteFee('payout', 5000, { ...DEFAULT_FEES, multiplier: 1 }).charge).toBe(10);
  });
});

describe('bank transfer in: a fixed charge for each range, on top', () => {
  it('everyone in a range pays the same, and is told to send amount + charge', () => {
    expect(sendForTransferIn(1000)).toEqual({ send: 1020, charge: 20 });
    expect(sendForTransferIn(1001)).toEqual({ send: 1101, charge: 100 });
    expect(sendForTransferIn(3000)).toEqual({ send: 3100, charge: 100 });
    expect(sendForTransferIn(5000)).toEqual({ send: 5100, charge: 100 });
    expect(sendForTransferIn(7500)).toEqual({ send: 7700, charge: 200 });
    expect(sendForTransferIn(10_000)).toEqual({ send: 10_200, charge: 200 });
    expect(sendForTransferIn(15_000)).toEqual({ send: 15_400, charge: 400 });
    expect(sendForTransferIn(100_000)).toEqual({ send: 100_600, charge: 600 });
  });

  it('whoever sends what the app says gets exactly what they asked for', () => {
    for (let want = 100; want <= 60_000; want += 37) {
      const { send } = sendForTransferIn(want);
      expect(send - transferInChargeOnArrival(send)).toBe(want);
    }
  });

  it('a transfer of a round amount pays its range, or the lower charge between ranges', () => {
    expect(transferInChargeOnArrival(10_000)).toBe(200); // ₦9,800 to the wallet
    expect(transferInChargeOnArrival(5000)).toBe(100);
    expect(transferInChargeOnArrival(5150)).toBe(100); // between ₦5,100 and ₦5,201: the lower charge
    expect(transferInChargeOnArrival(10)).toBe(10); // never more than arrived
  });

  it('never costs DandoEV: each charge covers Paystack at the top of its range', () => {
    for (const want of [1000, 5000, 10_000, 20_000, 1_000_000]) {
      const { send, charge } = sendForTransferIn(want);
      expect(charge).toBeGreaterThanOrEqual(paystackFee('transfer_in', send));
    }
  });

  it('nothing when switched off; ranges for the app', () => {
    expect(sendForTransferIn(5000, { ...DEFAULT_FEES, enabled: false })).toEqual({ send: 5000, charge: 0 });
    expect(transferInRanges()[1]).toEqual({ from: 1001, upTo: 5000, charge: 100 });
    expect(transferInRanges().at(-1)).toEqual({ from: 20_001, upTo: null, charge: 600 });
  });

  it('refuses ranges that go down, or charges that drop', () => {
    const bad = (transferInBands: any) => feeSettingsSchema.safeParse({ ...DEFAULT_FEES, transferInBands }).success;
    expect(bad(DEFAULT_FEES.transferInBands)).toBe(true);
    expect(bad([{ upTo: 5000, charge: 100 }, { upTo: 1000, charge: 200 }, { upTo: null, charge: 300 }])).toBe(false);
    expect(bad([{ upTo: 1000, charge: 200 }, { upTo: null, charge: 100 }])).toBe(false);
    expect(bad([{ upTo: 1000, charge: 200 }])).toBe(false);
  });
});
