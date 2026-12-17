import { describe, it, expect } from 'vitest';
import { DEFAULT_FEES, paystackFee, quoteFee } from '@/lib/fees';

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
