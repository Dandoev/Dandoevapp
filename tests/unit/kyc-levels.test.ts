import { describe, it, expect, vi, beforeEach } from 'vitest';

// A fake database: each test describes one customer's situation.
const db = {
  user: null as null | Record<string, any>,
  riders: [] as any[],
  bvn: null as any,
  docs: [] as { type: string; verificationStatus: 'pending' | 'verified' | 'rejected' }[],
  smile: null as any,
  address: null as any,
  guarantors: [] as any[],
};

const accepted = (kind: string) => ({ kind, status: 'accepted', ninVerified: true });
const TWO_ACCEPTED = [accepted('family_friend'), accepted('professional')];

vi.mock('@/lib/prisma', () => ({
  default: {
    user: { findUnique: async () => db.user },
    riderVerification: { findMany: async () => db.riders },
    bvnVerification: { findFirst: async () => db.bvn },
    kycDocument: { findMany: async () => db.docs },
    smileIdJob: { findFirst: async () => db.smile },
    addressVerification: { findFirst: async () => db.address },
    guarantor: { findMany: async () => db.guarantors },
    loan: { findFirst: async () => null },
  },
}));

import { getKycProgress, stageBlockedReason } from '@/lib/kyc-levels';

const future = new Date(Date.now() + 90 * 86_400_000);
const past = new Date(Date.now() - 86_400_000);
const rider = (status: string, expiresAt: Date | null = future) => ({ platformId: 'p1', status, expiresAt, rejectionReason: null, platform: { name: 'Glovo' } });

const DETAILS = { firstName: 'Ada', lastName: 'Obi', phone: '+2348031234567', isPhoneVerified: true, dateOfBirth: new Date('1995-01-01'), address: '12 Adeola Street', city: 'Yaba', state: 'Lagos' };
const setUser = (u: Record<string, any>) => { db.user = { ...DETAILS, bvnVerified: false, ninNumber: null, ninVerified: false, ...u }; };
const selfieMatched = (provider = 'mono') => ({ status: 'clear', submittedAt: new Date(), reviewOutcome: null, provider });

beforeEach(() => {
  setUser({});
  db.riders = [];
  db.bvn = null;
  db.docs = [];
  db.smile = null;
  db.address = null;
  // Most scenarios are about the other steps: guarantors (step 6) already done.
  db.guarantors = TWO_ACCEPTED;
});

describe('Unified KYC (no levels): details and work', () => {
  it('starts with the details: missing ones are named, and no stages are level-locked', async () => {
    setUser({ address: null, dateOfBirth: null });
    const p = await getKycProgress('u1');
    expect(p.details).toEqual({ state: 'not_started', missing: ['home address', 'date of birth'] });
    expect(p.nextStep).toBe('details');
    expect(p.kycCompleted).toBe(false);
    expect(stageBlockedReason(p, 'level2')).toBeNull();
    expect(stageBlockedReason(p, 'level1')).toBeNull();
    expect(stageBlockedReason(p, 'level3')).toBeNull();
  });

  it('with details done, the work step is next', async () => {
    const p = await getKycProgress('u1');
    expect(p.details.state).toBe('verified');
    expect(p.nextStep).toBe('rider');
    expect(p.kycCompleted).toBe(false);
  });

  it('details + submitted work still needs selfie, NIN, BVN, and address', async () => {
    db.riders = [rider('pending')];
    const p = await getKycProgress('u1');
    expect(p.nextStep).toBe('level2');
    expect(p.kycCompleted).toBe(false);
    expect(stageBlockedReason(p, 'level2')).toBeNull();
  });

  it('an expired work check no longer counts', async () => {
    db.riders = [rider('verified', past)];
    const p = await getKycProgress('u1');
    expect(p.rider.state).toBe('expired');
    expect(p.kycCompleted).toBe(false);
    expect(p.nextStep).toBe('rider');
  });
});

describe('Unified KYC: selfie, NIN, and BVN', () => {
  beforeEach(() => { db.riders = [rider('verified')]; });

  it('BVN is never level-blocked before selfie and NIN', async () => {
    const p = await getKycProgress('u1');
    expect(stageBlockedReason(p, 'level1')).toBeNull();
  });

  it('a NIN on its own does not count: the selfie is needed', async () => {
    setUser({ ninNumber: 'enc:v1:x', ninVerified: true });
    const p = await getKycProgress('u1');
    expect(p.level2.state).toBe('not_started');
    expect(p.nextStep).toBe('level2');
    expect(p.kycCompleted).toBe(false);
  });

  it('selfie matched to the NIN: the BVN is next', async () => {
    setUser({ ninNumber: 'enc:v1:x', ninVerified: true });
    db.smile = selfieMatched();
    const p = await getKycProgress('u1');
    expect(p.level2).toMatchObject({ state: 'verified', selfie: 'verified', method: 'mono' });
    expect(p.nextStep).toBe('level1');
    expect(p.kycCompleted).toBe(false);
    expect(stageBlockedReason(p, 'level1')).toBeNull();
    expect(stageBlockedReason(p, 'level3')).toBeNull();
  });

  it('selfie + NIN + BVN: proof of address is still needed to complete KYC', async () => {
    setUser({ bvnVerified: true, ninNumber: 'enc:v1:x', ninVerified: true });
    db.smile = selfieMatched();
    const p = await getKycProgress('u1');
    expect(p.nextStep).toBe('level3');
    expect(p.kycCompleted).toBe(false);
    expect(p.kycVerified).toBe(false);
  });

  it('a BVN without the selfie does not complete KYC', async () => {
    setUser({ bvnVerified: true });
    const p = await getKycProgress('u1');
    expect(p.level1.state).toBe('verified');
    expect(p.kycCompleted).toBe(false);
  });

  it('Mono Prove "clear" also counts as the selfie + NIN match', async () => {
    setUser({ bvnVerified: true, ninNumber: 'enc:v1:x', ninVerified: true });
    db.smile = selfieMatched('mono');
    const p = await getKycProgress('u1');
    expect(p.level2).toMatchObject({ state: 'verified', method: 'mono' });
  });

  it('a pending face match counts as submitted (kycCompleted) once address is submitted, but not kycVerified', async () => {
    setUser({ bvnVerified: true, ninVerified: true });
    db.smile = { status: 'attention', submittedAt: new Date(), reviewOutcome: null, provider: 'mono' };
    db.docs = [{ type: 'utility_bill', verificationStatus: 'verified' }];
    const p = await getKycProgress('u1');
    expect(p.level2.state).toBe('pending');
    expect(p.kycCompleted).toBe(true);
    expect(p.kycVerified).toBe(false);
  });

  it('a started-but-unfinished selfie does not count', async () => {
    db.smile = { status: 'initiated', submittedAt: null, reviewOutcome: null, provider: 'mono' };
    const p = await getKycProgress('u1');
    expect(p.level2.state).toBe('not_started');
  });

  it('a failed face match shows as rejected; a plain selfie photo then waits', async () => {
    setUser({ ninNumber: 'enc:v1:x', ninVerified: true });
    db.smile = { status: 'block', submittedAt: new Date(), reviewOutcome: null, provider: 'mono' };
    expect((await getKycProgress('u1')).level2.state).toBe('rejected');

    db.docs = [{ type: 'selfie', verificationStatus: 'pending' }];
    expect((await getKycProgress('u1')).level2.state).toBe('pending');
  });
});

describe('Unified KYC: proof of address completes KYC', () => {
  beforeEach(() => {
    db.riders = [rider('verified')];
    setUser({ bvnVerified: true, ninNumber: 'enc:v1:x', ninVerified: true });
    db.smile = selfieMatched();
  });

  it('a verified bill completes full KYC', async () => {
    db.docs = [{ type: 'utility_bill', verificationStatus: 'verified' }];
    const p = await getKycProgress('u1');
    expect(p.level3).toMatchObject({ state: 'verified', method: 'document' });
    expect(p.kycCompleted).toBe(true);
    expect(p.kycVerified).toBe(true);
    expect(p.nextStep).toBe('complete');
  });

  it('a clean Mono address check also completes full KYC', async () => {
    db.address = { status: 'verified', isFlagged: false, reviewOutcome: null };
    const p = await getKycProgress('u1');
    expect(p.kycCompleted).toBe(true);
    expect(p.kycVerified).toBe(true);
  });

  it('"unable to verify" asks for a bill and does not complete KYC', async () => {
    db.address = { status: 'unable_to_verify', isFlagged: false, reviewOutcome: null };
    const p = await getKycProgress('u1');
    expect(p.level3.state).toBe('needs_info');
    expect(p.kycCompleted).toBe(false);
  });

  it('proof of address without selfie/BVN does not complete KYC', async () => {
    setUser({});
    db.smile = null;
    db.docs = [{ type: 'utility_bill', verificationStatus: 'verified' }];
    const p = await getKycProgress('u1');
    expect(p.kycCompleted).toBe(false);
    expect(p.kycVerified).toBe(false);
  });
});

describe('Unified KYC: guarantors are the last step (6)', () => {
  beforeEach(() => {
    db.riders = [rider('verified')];
    setUser({ bvnVerified: true, ninNumber: 'enc:v1:x', ninVerified: true });
    db.smile = selfieMatched();
    db.docs = [{ type: 'utility_bill', verificationStatus: 'verified' }];
  });

  it('with the other five steps done but no guarantors, guarantors are next', async () => {
    db.guarantors = [];
    const p = await getKycProgress('u1');
    expect(p.guarantors).toEqual({ state: 'not_started', added: 0, accepted: 0, declined: 0 });
    expect(p.nextStep).toBe('guarantors');
    expect(p.kycCompleted).toBe(false);
  });

  it('two guarantors added and texted counts as submitted, not yet verified', async () => {
    db.guarantors = [{ kind: 'family_friend', status: 'invited', ninVerified: false }, { kind: 'professional', status: 'invited', ninVerified: false }];
    const p = await getKycProgress('u1');
    expect(p.guarantors.state).toBe('pending');
    expect(p.nextStep).toBe('complete');
    expect(p.kycCompleted).toBe(true);
    expect(p.kycVerified).toBe(false);
  });

  it('a guarantor who declined must be replaced', async () => {
    db.guarantors = [accepted('family_friend'), { kind: 'professional', status: 'declined', ninVerified: false }];
    const p = await getKycProgress('u1');
    expect(p.guarantors).toMatchObject({ state: 'needs_info', declined: 1, added: 1 });
    expect(p.nextStep).toBe('guarantors');
  });

  it('both accepted with a checked NIN: KYC fully verified', async () => {
    db.guarantors = TWO_ACCEPTED;
    const p = await getKycProgress('u1');
    expect(p.guarantors.state).toBe('verified');
    expect(p.kycVerified).toBe(true);
  });
});
