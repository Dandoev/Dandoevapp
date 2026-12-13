import { readDraft, writeDraft } from './resume';
import type { SavingsSelection } from './bnpl';

/**
 * Buy Now, Pay Later after KYC: connect the bank → choose a plan → guarantors (last) → review.
 * The application screen stays open underneath; the plan and "go to the review" are handed
 * back to it through these drafts (kept with the rest of the application's draft).
 */
export type ChosenPlan = { tenure: number; savingsPlan: SavingsSelection; repaymentIntervalDays?: number };

const planKey = (bikeId: string) => `apply.${bikeId}.plan`;
const readyKey = (bikeId: string) => `apply.${bikeId}.ready`;

export const chosenPlan = (bikeId: string) => readDraft<ChosenPlan>(planKey(bikeId));
export const choosePlan = (bikeId: string, plan: ChosenPlan) => writeDraft(planKey(bikeId), plan);

/** Plan and guarantors are done: the application screen opens on the review next time it shows. */
export const markReadyForReview = (bikeId: string) => writeDraft(readyKey(bikeId), true);
export function takeReadyForReview(bikeId: string): boolean {
  const ready = readDraft<boolean>(readyKey(bikeId));
  if (ready) writeDraft(readyKey(bikeId), false);
  return !!ready;
}
