import { api } from './api';
import type { Nav } from '../navigation';
import type { Bike, KycProgress, StepState } from './types';

const started = (s: StepState | undefined) => s === 'pending' || s === 'verified';

export const isKycDone = (k: KycProgress | null | undefined): boolean =>
  !!k && (k.kycCompleted ?? k.nextStep === 'complete');

export function kycStepCounts(k: KycProgress): { done: number; total: number } {
  const parts = [
    k.details.state === 'verified',
    started(k.rider.state),
    started(k.level2.state),
    k.level1.bvn === 'verified',
    started(k.level3.state),
    // Step 6, guarantors (older servers don't send it).
    ...(k.guarantors ? [started(k.guarantors.state)] : []),
  ];
  return { done: parts.filter(Boolean).length, total: parts.length };
}

/** Which screen handles the next incomplete KYC step, if any. */
export function nextScreenFor(
  k: KycProgress,
  bike?: Bike
): { name: 'EditProfile' | 'KycRider' | 'KycLevel2' | 'VerifyBvn' | 'KycLevel3' | 'KycGuarantors'; params?: any } | null {
  switch (k.nextStep) {
    case 'details': return { name: 'EditProfile', params: { kyc: true, ...(bike ? { bike } : {}) } };
    case 'rider': return { name: 'KycRider', params: bike ? { bike } : undefined };
    case 'level2': return { name: 'KycLevel2', params: bike ? { bike } : undefined };
    case 'level1': return { name: 'VerifyBvn', params: bike ? { bike } : undefined };
    case 'level3': return { name: 'KycLevel3', params: bike ? { bike } : undefined };
    case 'guarantors': return { name: 'KycGuarantors', params: bike ? { bike } : undefined };
    default: return null;
  }
}

/**
 * After completing any KYC step, fetch the latest KYC status and go straight
 * to the next incomplete step, or to KycLevelDone when all KYC parts are done.
 */
export async function advanceKyc(
  replace: Nav['replace'],
  bike?: Bike
): Promise<void> {
  try {
    const { data: k } = await api<{ data: KycProgress }>('/api/kyc/status');
    const next = nextScreenFor(k, bike);
    if (next) {
      (replace as any)(next.name, next.params);
      return;
    }
  } catch {
    // Fall through to completion screen if status check fails right after submit
  }
  (replace as any)('KycLevelDone', bike ? { bike } : undefined);
}
