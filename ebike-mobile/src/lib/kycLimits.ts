import { naira } from './format';
import type { KycProgress, LevelLimit } from './types';

/** "Up to 1 bike · ₦1,500,000" */
export const allowanceText = (l: { maxLoan: number; maxBikes: number }) =>
  l.maxBikes <= 0 ? 'Not able to apply yet' : `Up to ${l.maxBikes} bike${l.maxBikes === 1 ? '' : 's'} · ${naira(l.maxLoan)}`;

/** The lowest level that allows a plan of this amount, given what's already open (same rule as the server). */
export function levelNeeded(k: KycProgress['limits'], principal: number): LevelLimit['level'] | null {
  const fit = k.limits.find(l => k.open.bikes + 1 <= l.maxBikes && k.open.amount + principal <= l.maxLoan);
  return fit ? fit.level : null;
}

/** Which screen continues each level, from where the rider is. */
export function nextScreenFor(k: KycProgress): { name: 'EditProfile' | 'KycRider' | 'KycLevel2' | 'KycLevel1' | 'VerifyBvn' | 'KycLevel3'; params?: any } | null {
  switch (k.nextStep) {
    case 'details': return { name: 'EditProfile', params: { kyc: true } };
    case 'rider': return { name: 'KycRider' };
    case 'level2': return { name: 'KycLevel2' }; // selfie first, then NIN
    case 'level1': return { name: 'VerifyBvn' };
    case 'level3': return { name: 'KycLevel3' };
    default: return null;
  }
}
