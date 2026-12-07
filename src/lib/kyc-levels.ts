// ============================================================
// Unified KYC Verification (no levels) — powered exclusively by Mono
// Required only for Buy Now, Pay Later (BNPL). Outright buyers do not do KYC.
// All KYC parts are completed together:
//   1. Personal details  — name, verified phone, home address, date of birth (key 'details')
//   2. Work details      — delivery company, month started, activity screenshot (key 'rider')
//   3. Selfie & NIN      — Mono Prove live selfie + NIN check (or manual ID + selfie) (key 'level2')
//   4. BVN               — Mono BVN lookup / iGree OTP (key 'level1')
//   5. Proof of address  — Mono House Address lookup or utility bill / bank statement (key 'level3')
// ============================================================
import prisma from './prisma';
import { customerGuarantors } from './guarantor-invites';
import type { DocumentType } from '@prisma/client';

export type StepState = 'not_started' | 'pending' | 'needs_info' | 'verified' | 'rejected' | 'expired';

export const RIDER_VERIFICATION_VALID_MONTHS = 6;

export const ID_DOCUMENT_TYPES: DocumentType[] = ['national_id', 'passport', 'drivers_license'];
export const ADDRESS_DOCUMENT_TYPES: DocumentType[] = ['utility_bill', 'bank_statement'];

/** Which level each uploadable document belongs to. */
export const DOCUMENT_LEVEL: Partial<Record<DocumentType, 2 | 3>> = {
  national_id: 2,
  passport: 2,
  drivers_license: 2,
  selfie: 2,
  utility_bill: 3,
  bank_statement: 3,
};

export interface KycProgress {
  /** Name, verified phone, address and date of birth on the profile. */
  details: { state: StepState; missing: string[] };
  rider: {
    state: StepState;
    platforms: { platform: string; state: StepState; expiresAt: string | null; rejectionReason: string | null }[];
  };
  level1: { state: StepState; bvn: StepState; nin: StepState };
  level2: { state: StepState; nin: StepState; idDocument: StepState; selfie: StepState; method: 'mono' | 'manual' | null };
  level3: { state: StepState; method: 'visit' | 'document' | null };
  /** Step 6: two guarantors (family/friend + working person). pending = added and texted, verified = both accepted with a checked NIN. */
  guarantors: { state: StepState; added: number; accepted: number; declined: number };
  /** Highest level verified (legacy compatibility; 3 = all KYC verified). */
  verifiedLevel: 0 | 1 | 2 | 3;
  /** True once all KYC parts are submitted or verified (ready to apply for BNPL). */
  kycCompleted: boolean;
  /** True once all KYC parts are fully verified (ready for BNPL bike handover). */
  kycVerified: boolean;
  riderVerified: boolean;
  /** The next incomplete KYC part, or 'complete' when all are submitted/verified. */
  nextStep: 'details' | 'rider' | 'level1' | 'level2' | 'level3' | 'guarantors' | 'complete';
}

const docState = (s: 'pending' | 'verified' | 'rejected' | undefined): StepState =>
  s === 'verified' ? 'verified' : s === 'rejected' ? 'rejected' : s === 'pending' ? 'pending' : 'not_started';

/** Combine part states: all verified → verified; any rejected → rejected; anything submitted → pending. */
function combine(parts: StepState[]): StepState {
  if (parts.every((p) => p === 'verified')) return 'verified';
  if (parts.some((p) => p === 'rejected')) return 'rejected';
  if (parts.some((p) => p === 'needs_info')) return 'needs_info';
  if (parts.some((p) => p !== 'not_started')) return 'pending';
  return 'not_started';
}

/** A stage counts as "submitted" once the customer has done their part (staff may still be reviewing). */
export const isSubmitted = (s: StepState) => s === 'pending' || s === 'verified';

export async function getKycProgress(userId: string): Promise<KycProgress> {
  const now = new Date();

  const [user, riderVerifications, latestBvn, documents, latestSmile, latestAddress, guarantorRows] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { bvnVerified: true, ninNumber: true, ninVerified: true, firstName: true, lastName: true, phone: true, isPhoneVerified: true, dateOfBirth: true, address: true, city: true, state: true },
    }),
    prisma.riderVerification.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      include: { platform: { select: { name: true } } },
    }),
    prisma.bvnVerification.findFirst({ where: { userId }, orderBy: { createdAt: 'desc' } }),
    prisma.kycDocument.findMany({
      where: { userId, type: { in: [...ID_DOCUMENT_TYPES, 'selfie', ...ADDRESS_DOCUMENT_TYPES] } },
      orderBy: { uploadedAt: 'desc' },
      select: { type: true, verificationStatus: true },
    }),
    prisma.smileIdJob.findFirst({
      // Skip only sessions that never started. A plain NOT { reason } would also drop every
      // passed check (reason is NULL there), so the selfie step would never count as done.
      where: { userId, OR: [{ reason: null }, { reason: { not: 'token_request_failed' } }] },
      orderBy: { createdAt: 'desc' },
      select: { status: true, submittedAt: true, reviewOutcome: true, provider: true },
    }),
    prisma.addressVerification.findFirst({
      where: { userId, NOT: { status: 'error' } },
      orderBy: { createdAt: 'desc' },
      select: { status: true, isFlagged: true, reviewOutcome: true },
    }),
    customerGuarantors(prisma, userId),
  ]);

  // ---- Level 1, step 1: the rider's details ----
  const missing: string[] = [];
  if (user) {
    if (!user.firstName?.trim() || !user.lastName?.trim()) missing.push('name');
    if (!user.phone || !user.isPhoneVerified) missing.push('phone number');
    if (!user.address || !user.city || !user.state) missing.push('home address');
    if (!user.dateOfBirth) missing.push('date of birth');
  }
  const detailsState: StepState = !user ? 'not_started' : missing.length ? 'not_started' : 'verified';

  // ---- Level 1, step 2: rider verification (latest per platform) ----
  const latestPerPlatform = new Map<string, (typeof riderVerifications)[number]>();
  for (const v of riderVerifications) if (!latestPerPlatform.has(v.platformId)) latestPerPlatform.set(v.platformId, v);
  const platforms = [...latestPerPlatform.values()].map((v) => {
    const expired = v.status === 'expired' || (v.status === 'verified' && !!v.expiresAt && v.expiresAt < now);
    return {
      platform: v.platform.name,
      state: (expired ? 'expired' : v.status) as StepState,
      expiresAt: v.expiresAt?.toISOString() ?? null,
      rejectionReason: v.rejectionReason,
    };
  });
  const riderState: StepState = platforms.some((p) => p.state === 'verified')
    ? 'verified'
    : platforms.some((p) => p.state === 'pending')
      ? 'pending'
      : platforms.some((p) => p.state === 'needs_info')
        ? 'needs_info'
        : platforms.some((p) => p.state === 'expired')
          ? 'expired'
          : platforms.some((p) => p.state === 'rejected')
            ? 'rejected'
            : 'not_started';

  // ---- Level 1: BVN + NIN ----
  const bvnState: StepState = user?.bvnVerified
    ? 'verified'
    : latestBvn?.status === 'review'
      ? 'pending'
      : latestBvn?.status === 'failed'
        ? 'rejected'
        : 'not_started';
  // NIN: Bytid lookup at Level 1, or (older accounts) matched on the BVN record.
  const ninState: StepState = user?.ninVerified || latestBvn?.ninMatched === true ? 'verified' : 'not_started';
  // Level 1 is the BVN (the delivery company is the 'rider' step, shown in the same level).
  const level1: StepState = bvnState;

  // ---- Level 2: NIN + ID + selfie ----
  // Preferred: an automatic check — NIN looked up with NIMC and the selfie matched to the
  // NIMC photo (Smile ID Biometric KYC, or Bytid), which covers all three parts at once.
  const smile: StepState = !latestSmile
    ? 'not_started'
    : latestSmile.status === 'clear' || latestSmile.reviewOutcome === 'approved'
      ? 'verified'
      : latestSmile.status === 'block' || latestSmile.reviewOutcome === 'rejected'
        ? 'rejected'
        : latestSmile.status === 'attention' || (latestSmile.status === 'initiated' && latestSmile.submittedAt)
          ? 'pending'
          : 'not_started';

  // Fallback: manual upload of an ID and selfie, reviewed by staff.
  const latestOf = (types: DocumentType[]) => documents.find((d) => types.includes(d.type))?.verificationStatus;
  const manualId = docState(latestOf(ID_DOCUMENT_TYPES));
  const manualSelfie = docState(latestOf(['selfie']));
  // NIN is verified when it matched the BVN record, or staff verified a national ID document.
  const manualNin: StepState =
    user?.ninVerified || latestBvn?.ninMatched === true || latestOf(['national_id']) === 'verified'
      ? 'verified'
      : latestBvn?.ninMatched === false
        ? 'rejected'
        : user?.ninNumber
          ? 'pending'
          : 'not_started';

  const useSmile = smile === 'verified' || smile === 'pending';
  const nin = useSmile ? smile : manualNin;
  // The live selfie matched to the NIN photo is the ID check; an ID card photo is optional.
  const idDocument = manualId;
  const selfie = useSmile ? smile : manualSelfie;
  // Level 2 starts with the selfie: a NIN typed on its own doesn't count as submitted.
  const manualStarted = manualSelfie !== 'not_started';
  const level2: StepState = useSmile
    ? smile
    : !manualStarted
      ? smile === 'rejected' ? 'rejected' : 'not_started'
      : combine([manualNin, manualSelfie]);

  // ---- Level 3: proof of address ----
  // Preferred: a Bytid address check from the customer's phone. Partial or negative results wait for staff.
  const visit: StepState = !latestAddress || latestAddress.status === 'cancelled'
    ? 'not_started'
    : latestAddress.reviewOutcome === 'approved'
      ? 'verified'
      : latestAddress.reviewOutcome === 'rejected'
        ? 'rejected'
        : latestAddress.status === 'verified'
          ? latestAddress.isFlagged ? 'pending' : 'verified'
          : latestAddress.status === 'requested' || latestAddress.status === 'not_verified'
            ? 'pending'
            : 'needs_info'; // unable_to_verify — book again or upload a bill
  // Fallback: utility bill or bank statement reviewed by staff.
  const addressDoc = docState(latestOf(ADDRESS_DOCUMENT_TYPES));
  const level3: StepState =
    visit === 'verified' || addressDoc === 'verified'
      ? 'verified'
      : visit === 'pending' || addressDoc === 'pending'
        ? 'pending'
        : addressDoc !== 'not_started'
          ? addressDoc
          : visit;
  const level3Method: 'visit' | 'document' | null =
    visit !== 'not_started' && (visit === 'verified' || visit === 'pending' || addressDoc === 'not_started')
      ? 'visit'
      : addressDoc !== 'not_started'
        ? 'document'
        : null;

  // ---- Step 6: guarantors (last) ----
  const gAdded = guarantorRows.filter((g) => g.status !== 'declined').length;
  const gAccepted = guarantorRows.filter((g) => g.status === 'accepted' && g.ninVerified).length;
  const gDeclined = guarantorRows.filter((g) => g.status === 'declined').length;
  const guarantorsState: StepState = gAccepted >= 2
    ? 'verified'
    : gDeclined > 0
      ? 'needs_info' // replace the one who declined
      : gAdded >= 2
        ? 'pending'
        : 'not_started';

  const l1 = detailsState === 'verified' && isSubmitted(riderState);
  const l2 = l1 && level2 === 'verified' && bvnState === 'verified';
  const l3 = l2 && level3 === 'verified';
  const verifiedLevel: KycProgress['verifiedLevel'] = l3 ? 3 : l2 ? 2 : l1 ? 1 : 0;

  const nextStep: KycProgress['nextStep'] = detailsState !== 'verified'
    ? 'details'
    : !isSubmitted(riderState)
      ? 'rider'
      : !isSubmitted(level2)
        ? 'level2'
        : bvnState !== 'verified'
          ? 'level1'
          : !isSubmitted(level3)
            ? 'level3'
            : !isSubmitted(guarantorsState)
              ? 'guarantors'
              : 'complete';

  const kycCompleted = nextStep === 'complete';
  const kycVerified =
    detailsState === 'verified' &&
    isSubmitted(riderState) &&
    level2 === 'verified' &&
    bvnState === 'verified' &&
    level3 === 'verified' &&
    guarantorsState === 'verified';

  return {
    details: { state: detailsState, missing },
    rider: { state: riderState, platforms },
    level1: { state: level1, bvn: bvnState, nin: ninState },
    level2: {
      state: level2,
      nin,
      idDocument,
      selfie,
      method:
        useSmile || smile === 'rejected'
          ? 'mono'
          : manualStarted ? 'manual' : null,
    },
    level3: { state: level3, method: level3Method },
    guarantors: { state: guarantorsState, added: gAdded, accepted: gAccepted, declined: gDeclined },
    verifiedLevel,
    kycCompleted,
    kycVerified,
    riderVerified: riderState === 'verified',
    nextStep,
  };
}

/**
 * KYC has no levels anymore — all stages can be completed in any order at once.
 */
export function stageBlockedReason(_progress: KycProgress, _stage: 'level1' | 'level2' | 'level3'): string | null {
  return null;
}
