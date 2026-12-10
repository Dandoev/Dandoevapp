import { readDraft, writeDraft } from './resume';
import type { Bike } from './types';

// KYC is done for a bike: the rider picks their product first. The bike is remembered on
// the phone so a rider who stops halfway carries on with the same bike from Home or Profile.
const KEY = 'kyc.bike';

export const rememberKycBike = (bike: Bike) => writeDraft(KEY, bike);
export const kycBike = (): Bike | undefined => readDraft<Bike>(KEY);

// The plan length the rider picked on the bike screen, so "Choose a plan" opens on it after KYC.
const PLAN_KEY = 'kyc.tenure';
export const rememberKycTenure = (months: number) => writeDraft(PLAN_KEY, months);
export const kycTenure = (): number | undefined => readDraft<number>(PLAN_KEY);
