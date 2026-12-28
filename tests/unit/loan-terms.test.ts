import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/prisma', () => ({ default: {} }));

import { DEFAULT_LOAN_TERMS, quotePlan, repaymentDueDates, deliveryFeeFor, fromAmount, perPaymentLabel, insuranceFor } from '@/lib/loan-terms';
import { calculateInstallment } from '@/lib/utils';
import { savingsPerRepayment } from '@/lib/loan-engine';

describe('quotePlan', () => {
  it('defaults to weekly payments', () => {
    const q = quotePlan(800_000, 12);
    expect(q.repaymentIntervalDays).toBe(7);
    expect(q.numberOfInstallments).toBe(51); // floor(360 / 7)
    // 800k + 4% × 12 months interest (384k) + 10% insurance (80k) + 20k; no savings
    expect(q.totalRepayable).toBe(800_000 + 384_000 + 80_000 + 20_000);
    expect(q.healthInsuranceFee).toBe(80_000);
    expect(q.installmentAmount).toBe(Math.ceil(q.totalRepayable / 51));
    expect(q.savingsPerPayment).toBe(0);
  });

  it("keeps the savings inside an older loan's payments", () => {
    const q = quotePlan(800_000, 12, { ...DEFAULT_LOAN_TERMS, savingsPerDay: 1000 });
    expect(q.totalSavings).toBe(360_000);
    expect(q.savingsPerPayment).toBe(7_000);
  });

  it('charges comprehensive insurance as a % of the bike price', () => {
    expect(quotePlan(1_000_000, 12).healthInsuranceFee).toBe(100_000);
    expect(quotePlan(1_000_000, 12, { ...DEFAULT_LOAN_TERMS, insurancePercent: 5 }).healthInsuranceFee).toBe(50_000);
    expect(insuranceFor(850_000, { healthInsuranceFee: 60_000, insurancePercent: 10 })).toBe(85_000);
  });

  it("keeps an older loan's saved fixed insurance amount", () => {
    // A saved loan's terms carry the ₦ amount and no percentage.
    const saved = { ...DEFAULT_LOAN_TERMS, insurancePercent: undefined, healthInsuranceFee: 60_000 };
    expect(quotePlan(800_000, 12, saved).healthInsuranceFee).toBe(60_000);
    expect(calculateInstallment(800_000, 4, 12, { healthInsuranceFee: 60_000 }).healthInsuranceFee).toBe(60_000);
    expect(calculateInstallment(800_000, 4, 12).healthInsuranceFee).toBe(80_000);
  });

  it('adds the delivery fee to the total', () => {
    expect(quotePlan(800_000, 12, DEFAULT_LOAN_TERMS, 10_000).totalRepayable - quotePlan(800_000, 12).totalRepayable).toBe(10_000);
  });

  it('pays once a month on monthly plans', () => {
    const q = quotePlan(600_000, 6, { ...DEFAULT_LOAN_TERMS, repaymentIntervalDays: 30, savingsPerDay: 1000 });
    expect(q.numberOfInstallments).toBe(6);
    expect(q.savingsPerPayment).toBe(30_000);
  });

  it('the payments always cover the total', () => {
    for (const days of [1, 2, 7, 14, 30]) {
      const q = quotePlan(1_234_567, 18, { ...DEFAULT_LOAN_TERMS, repaymentIntervalDays: days });
      expect(q.installmentAmount * q.numberOfInstallments).toBeGreaterThanOrEqual(q.totalRepayable);
    }
  });
});

describe('repaymentDueDates', () => {
  const start = new Date(2026, 11, 3); // Thursday 3 Dec 2026

  it('falls on the chosen weekday, a week apart', () => {
    const dates = repaymentDueDates(start, 3, 7, 1); // Mondays
    expect(dates.map((d) => d.getDay())).toEqual([1, 1, 1]);
    expect(dates[0].getDate()).toBe(14); // first Monday at least a week after approval
    expect((dates[1].getTime() - dates[0].getTime()) / 86_400_000).toBe(7);
  });

  it('keeps the approval weekday when none is set', () => {
    expect(repaymentDueDates(start, 2, 7, null).map((d) => d.getDate())).toEqual([10, 17]);
  });

  it('uses the same date each month for monthly plans', () => {
    expect(repaymentDueDates(start, 2, 30, 1).map((d) => [d.getMonth(), d.getDate()])).toEqual([[0, 3], [1, 3]]);
  });
});

describe('delivery, labels and savings', () => {
  it('charges delivery by state, and nothing for pick-up', () => {
    expect(deliveryFeeFor('pickup', 'Lagos', DEFAULT_LOAN_TERMS)).toBe(0);
    expect(deliveryFeeFor('home', ' lagos ', DEFAULT_LOAN_TERMS)).toBe(10_000);
    expect(deliveryFeeFor('home', 'Abuja', DEFAULT_LOAN_TERMS)).toBe(20_000);
  });

  it('labels the price per payment', () => {
    expect(perPaymentLabel(7)).toBe('/ week');
    expect(perPaymentLabel(2)).toBe('/ 2 days');
  });

  it('quotes the cheapest plan for "from" prices', () => {
    expect(fromAmount(800_000)).toBe(Math.min(...[6, 12, 18].map((t) => quotePlan(800_000, t).installmentAmount)));
  });

  it('moves one interval of savings per paid repayment', () => {
    expect(savingsPerRepayment({ savingsPerDay: 1000, repaymentIntervalDays: 7 })).toBe(7000);
    expect(savingsPerRepayment({ savingsPerDay: '500', repaymentIntervalDays: 30 })).toBe(15000);
  });
});
