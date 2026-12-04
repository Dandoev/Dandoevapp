import { describe, it, expect } from 'vitest';
import {
  DEFAULT_SAVINGS_PLANS,
  quoteSavingsPlan,
  savingsSelectionSchema,
} from '@/lib/savings-plans';

describe('quoteSavingsPlan', () => {
  it('returns zero savings when type is none or omitted', () => {
    const q = quoteSavingsPlan({ type: 'none' }, 12);
    expect(q.monthlyContribution).toBe(0);
    expect(q.equivalentDailyRate).toBe(0);
    expect(q.totalPrincipalSaved).toBe(0);
    expect(q.estimatedInterest).toBe(0);
    expect(quoteSavingsPlan(null, 12).type).toBe('none');
  });

  it('calculates daily, weekly, and monthly plans with their respective interest rates', () => {
    const customSettings = {
      daily: { interestRatePercent: 2, defaultAmount: 1000 },
      weekly: { interestRatePercent: 1.5, defaultAmount: 7000 },
      monthly: { interestRatePercent: 1, defaultAmount: 20000 },
      custom: { interestRatePercent: 2.5, defaultAmount: 500 },
    };

    const daily = quoteSavingsPlan({ type: 'daily', amount: 1000 }, 6, customSettings);
    expect(daily.monthlyContribution).toBe(30_000);
    expect(daily.equivalentDailyRate).toBe(1000);
    expect(daily.interestRatePercent).toBe(2);
    expect(daily.totalPrincipalSaved).toBe(180_000);
    // 30,000 * (6 * 7 / 2) * 0.02 = 12,600
    expect(daily.estimatedInterest).toBe(12_600);

    const weekly = quoteSavingsPlan({ type: 'weekly', amount: 7000 }, 12, customSettings);
    expect(weekly.monthlyContribution).toBe(30_000);
    expect(weekly.interestRatePercent).toBe(1.5);

    const monthly = quoteSavingsPlan({ type: 'monthly', amount: 20_000 }, 12, customSettings);
    expect(monthly.monthlyContribution).toBe(20_000);
    expect(monthly.totalPrincipalSaved).toBe(240_000);
    // 20,000 * (12 * 13 / 2) * 0.01 = 15,600
    expect(monthly.estimatedInterest).toBe(15_600);
  });

  it('calculates custom hourly and daily intervals into monthly equivalents and interest', () => {
    // 100 every 1 hour = 720 times per 30-day month = 72,000 / month
    const hourly = quoteSavingsPlan(
      { type: 'custom', amount: 100, customEvery: 1, customUnit: 'hour' },
      6,
      DEFAULT_SAVINGS_PLANS
    );
    expect(hourly.intervalLabel).toBe('Every hour');
    expect(hourly.contributionsPerMonth).toBe(720);
    expect(hourly.monthlyContribution).toBe(72_000);
    expect(hourly.equivalentDailyRate).toBe(2400);
    expect(hourly.totalPrincipalSaved).toBe(432_000);
    expect(hourly.estimatedInterest).toBe(22_680);

    // 2,000 every 2 days = 15 times per month = 30,000 / month
    const everyTwoDays = quoteSavingsPlan(
      { type: 'custom', amount: 2000, customEvery: 2, customUnit: 'day' },
      12,
      DEFAULT_SAVINGS_PLANS
    );
    expect(everyTwoDays.intervalLabel).toBe('Every 2 days');
    expect(everyTwoDays.monthlyContribution).toBe(30_000);
    expect(everyTwoDays.equivalentDailyRate).toBe(1000);
  });
});

describe('savingsSelectionSchema', () => {
  it('accepts none without amount or custom fields', () => {
    expect(savingsSelectionSchema.safeParse({ type: 'none' }).success).toBe(true);
  });

  it('requires amount >= 50 and a system-provided interval for custom plans', () => {
    expect(savingsSelectionSchema.safeParse({ type: 'custom', amount: 500 }).success).toBe(false);
    expect(savingsSelectionSchema.safeParse({ type: 'custom', amount: 20, customEvery: 1, customUnit: 'hour' }).success).toBe(false);
    expect(savingsSelectionSchema.safeParse({ type: 'custom', amount: 500, customEvery: 5, customUnit: 'hour' }).success).toBe(false);
    expect(savingsSelectionSchema.safeParse({ type: 'custom', amount: 500, customEvery: 6, customUnit: 'hour' }).success).toBe(true);
    expect(savingsSelectionSchema.safeParse({ type: 'custom', amount: 1500, customEvery: 3, customUnit: 'day' }).success).toBe(true);
  });
});
