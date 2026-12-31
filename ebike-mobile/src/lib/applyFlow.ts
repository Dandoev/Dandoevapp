import { readDraft, writeDraft } from './resume';
import type { Bike } from './types';

/**
 * Buy Now, Pay Later after KYC: connect the bank → choose a plan → guarantors (last) → review.
 * The application screen stays open underneath; the plan and "go to the review" are handed
 * back to it through these drafts (kept with the rest of the application's draft).
 */
export type ChosenPlan = { tenure: number; repaymentIntervalDays?: number };

const planKey = (bikeId: string) => `apply.${bikeId}.plan`;
const readyKey = (bikeId: string) => `apply.${bikeId}.ready`;

export const chosenPlan = (bikeId: string) => readDraft<ChosenPlan>(planKey(bikeId));
export const choosePlan = (bikeId: string, plan: ChosenPlan) => writeDraft(planKey(bikeId), plan);

// The colour picked on the bike page (or the review), kept with the application.
const colourKey = (bikeId: string) => `apply.${bikeId}.colour`;
export const chosenColour = (bikeId: string) => readDraft<string>(colourKey(bikeId));
export const chooseColour = (bikeId: string, colour: string) => writeDraft(colourKey(bikeId), colour);

/** The bike's only colour, or the one picked if the bike still comes in it. */
export function colourOf(bike: Pick<Bike, 'colors'>, picked: string | null | undefined): string | undefined {
  const all = bike.colors ?? [];
  return all.length === 1 ? all[0] : all.find(x => x === picked);
}
/** More than one colour and none picked yet. */
export const needsColour = (bike: Pick<Bike, 'colors'>, picked: string | null | undefined) => (bike.colors?.length ?? 0) > 1 && !colourOf(bike, picked);

/** Plan and guarantors are done: the application screen opens on the review next time it shows. */
export const markReadyForReview = (bikeId: string) => writeDraft(readyKey(bikeId), true);
export function takeReadyForReview(bikeId: string): boolean {
  const ready = readDraft<boolean>(readyKey(bikeId));
  if (ready) writeDraft(readyKey(bikeId), false);
  return !!ready;
}
