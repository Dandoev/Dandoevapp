import { describe, expect, it } from 'vitest';
import { mapProveDecision, monoReference } from '@/lib/mono-kyc';
import { createOrderSchema, createLoanSchema } from '@/lib/schemas';

describe('Mono Prove mapping & references', () => {
  it('generates clean ASCII references', () => {
    expect(monoReference('l2', 'job-123/abc')).toBe('dandoev_l2_job-123_abc');
  });

  it('maps Mono Prove events and statuses accurately', () => {
    expect(mapProveDecision({ event: 'mono.prove.data_verification_initiated', status: 'pending' }).pending).toBe(true);
    expect(mapProveDecision({ event: 'mono.prove.data_verification_successful', liveness_passed: true })).toEqual({
      pending: false,
      status: 'clear',
      reason: null,
      livenessPassed: true,
    });
    expect(mapProveDecision({ event: 'mono.prove.data_verification_awaiting_review' }).status).toBe('attention');
    expect(mapProveDecision({ event: 'mono.prove.data_verification_rejected' }).status).toBe('block');
    expect(mapProveDecision({ event: 'mono.prove.data_verification_cancelled' })).toEqual({
      pending: false,
      status: 'error',
      reason: 'cancelled',
      livenessPassed: false,
    });
    expect(mapProveDecision({ event: 'mono.prove.data_verification_expired' }).reason).toBe('liveness_expired');
  });
});

describe('Order & Loan schemas accept seeded non-UUID bike IDs', () => {
  it('accepts seed-bike-X2 in cart order payload', () => {
    const parsed = createOrderSchema.safeParse({
      items: [{ bikeId: 'seed-bike-X2', quantity: 2 }],
      paymentMethod: 'card',
      deliveryType: 'home',
      deliveryAddress: 'Amuwo-Odofin, Lagos',
      deliveryCity: 'Festac',
      deliveryState: 'Lagos',
      deliveryPhone: '08031234567',
    });
    expect(parsed.success).toBe(true);
  });

  it('accepts seed-bike-X2 in BNPL loan payload', () => {
    const parsed = createLoanSchema.safeParse({
      bikeId: 'seed-bike-X2',
      bikeName: 'DandoEv X2',
      bikePrice: 850000,
      downPayment: 0,
      loanAmount: 850000,
      interestRate: 0.05,
      serviceFee: 0,
      tenure: 12,
      monthlyRepayment: 20000,
      totalRepayable: 1000000,
    });
    expect(parsed.success).toBe(true);
  });
});
