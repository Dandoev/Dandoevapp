import { describe, it, expect, vi, beforeEach } from 'vitest';

// A fake database: each test describes one customer's situation.
const db = {
  user: null as null | Record<string, any>,
  riders: [] as any[],
  bvn: null as any,
  docs: [] as { type: string; verificationStatus: 'pending' | 'verified' | 'rejected' }[],
  smile: null as any,
  address: null as any,
};

vi.mock('@/lib/prisma', () => ({
  default: {
    user: { findUnique: async () => db.user },
    riderVerification: { findMany: async () => db.riders },
    bvnVerification: { findFirst: async () => db.bvn },
    kycDocument: { findMany: async () => db.docs },
    smileIdJob: { findFirst: async () => db.smile },
    addressVerification: { findFirst: async () => db.address },
  },
}));

import { getKycProgress, stageBlockedReason } from '@/lib/kyc-levels';

const future = new Date(Date.now() + 90 * 86_400_000);
const past = new Date(Date.now() - 86_400_000);
const rider = (status: string, expiresAt: Date | null = future) => ({ platformId: 'p1', status, expiresAt, rejectionReason: null, platform: { name: 'Glovo' } });

const DETAILS = { firstName: 'Ada', lastName: 'Obi', phone: '+2348031234567', isPhoneVerified: true, dateOfBirth: new Date('1995-01-01'), address: '12 Adeola Street', city: 'Yaba', state: 'Lagos' };
const setUser = (u: Record<string, any>) => { db.user = { ...DETAILS, bvnVerified: false, ninNumber: null, ninVerified: false, ...u }; };
const selfieMatched = (provider = 'bytid') => ({ status: 'clear', submittedAt: new Date(), reviewOutcome: null, provider });

beforeEach(() => {
  setUser({});
  db.riders = [];
  db.bvn = null;
  db.docs = [];
  db.smile = null;
  db.address = null;
});

describe('Level 1: your details and your work', () => {
  it('starts with the details: missing ones are named', async () => {
    setUser({ address: null, dateOfBirth: null });
    const p = await getKycProgress('u1');
    expect(p.details).toEqual({ state: 'not_started', missing: ['home address', 'date of birth'] });
    expect(p.nextStep).toBe('details');
    expect(p.verifiedLevel).toBe(0);
    expect(stageBlockedReason(p, 'level2')).toMatch(/home address, date of birth/);
  });

  it('with details done, the work step is next', async () => {
    const p = await getKycProgress('u1');
    expect(p.details.state).toBe('verified');
    expect(p.nextStep).toBe('rider');
    expect(stageBlockedReason(p, 'level2')).toMatch(/work details/i);
  });

  it('details + submitted work = Level 1; the selfie is next', async () => {
    db.riders = [rider('pending')];
    const p = await getKycProgress('u1');
    expect(p.verifiedLevel).toBe(1);
    expect(p.nextStep).toBe('level2');
    expect(stageBlockedReason(p, 'level2')).toBeNull();
  });

  it('an expired work check no longer counts', async () => {
    db.riders = [rider('verified', past)];
    const p = await getKycProgress('u1');
    expect(p.rider.state).toBe('expired');
    expect(p.verifiedLevel).toBe(0);
    expect(p.nextStep).toBe('rider');
  });
});

describe('Level 2: selfie, then NIN, then BVN', () => {
  beforeEach(() => { db.riders = [rider('verified')]; });

  it('the BVN waits for the selfie and NIN', async () => {
    const p = await getKycProgress('u1');
    expect(stageBlockedReason(p, 'level1')).toMatch(/selfie and add your NIN/);
  });

  it('a NIN on its own does not count: the selfie is needed', async () => {
    setUser({ ninNumber: 'enc:v1:x', ninVerified: true });
    const p = await getKycProgress('u1');
    expect(p.level2.state).toBe('not_started');
    expect(p.nextStep).toBe('level2');
  });

  it('selfie matched to the NIN: the BVN is next, still Level 1', async () => {
    setUser({ ninNumber: 'enc:v1:x', ninVerified: true });
    db.smile = selfieMatched();
    const p = await getKycProgress('u1');
    expect(p.level2).toMatchObject({ state: 'verified', selfie: 'verified', method: 'bytid' });
    expect(p.verifiedLevel).toBe(1);
    expect(p.nextStep).toBe('level1');
    expect(stageBlockedReason(p, 'level1')).toBeNull();
    expect(stageBlockedReason(p, 'level3')).toMatch(/finish Level 2/);
  });

  it('selfie + NIN + BVN = Level 2; proof of address is next', async () => {
    setUser({ bvnVerified: true, ninNumber: 'enc:v1:x', ninVerified: true });
    db.smile = selfieMatched();
    const p = await getKycProgress('u1');
    expect(p.verifiedLevel).toBe(2);
    expect(p.nextStep).toBe('level3');
    expect(stageBlockedReason(p, 'level3')).toBeNull();
  });

  it('a BVN without the selfie is still Level 1', async () => {
    setUser({ bvnVerified: true });
    const p = await getKycProgress('u1');
    expect(p.level1.state).toBe('verified');
    expect(p.verifiedLevel).toBe(1);
  });

  it('Smile ID "clear" also counts as the selfie + NIN match', async () => {
    setUser({ bvnVerified: true, ninNumber: 'enc:v1:x', ninVerified: true });
    db.smile = selfieMatched('smile_id');
    const p = await getKycProgress('u1');
    expect(p.level2).toMatchObject({ state: 'verified', method: 'smile_id' });
    expect(p.verifiedLevel).toBe(2);
  });

  it('a result still being checked is not Level 2 yet', async () => {
    setUser({ bvnVerified: true, ninVerified: true });
    db.smile = { status: 'attention', submittedAt: new Date(), reviewOutcome: null, provider: 'bytid' };
    const p = await getKycProgress('u1');
    expect(p.level2.state).toBe('pending');
    expect(p.verifiedLevel).toBe(1);
  });

  it('a started-but-unfinished selfie does not count', async () => {
    db.smile = { status: 'initiated', submittedAt: null, reviewOutcome: null, provider: 'bytid' };
    const p = await getKycProgress('u1');
    expect(p.level2.state).toBe('not_started');
  });

  it('a failed face match shows as rejected; a plain selfie photo then waits', async () => {
    setUser({ ninNumber: 'enc:v1:x', ninVerified: true });
    db.smile = { status: 'block', submittedAt: new Date(), reviewOutcome: null, provider: 'bytid' };
    expect((await getKycProgress('u1')).level2.state).toBe('rejected');

    db.docs = [{ type: 'selfie', verificationStatus: 'pending' }];
    expect((await getKycProgress('u1')).level2.state).toBe('pending');
  });
});

describe('Level 3: proof of address', () => {
  beforeEach(() => {
    db.riders = [rider('verified')];
    setUser({ bvnVerified: true, ninNumber: 'enc:v1:x', ninVerified: true });
    db.smile = selfieMatched();
  });

  it('a verified bill completes Level 3', async () => {
    db.docs = [{ type: 'utility_bill', verificationStatus: 'verified' }];
    const p = await getKycProgress('u1');
    expect(p.level3).toMatchObject({ state: 'verified', method: 'document' });
    expect(p.verifiedLevel).toBe(3);
    expect(p.nextStep).toBe('complete');
  });

  it('a clean Bytid address check also counts', async () => {
    db.address = { status: 'verified', isFlagged: false, reviewOutcome: null };
    expect((await getKycProgress('u1')).verifiedLevel).toBe(3);
  });

  it('"unable to verify" asks for a bill', async () => {
    db.address = { status: 'unable_to_verify', isFlagged: false, reviewOutcome: null };
    expect((await getKycProgress('u1')).level3.state).toBe('needs_info');
  });

  it('levels count only in order: an address without Level 2 is still Level 1', async () => {
    setUser({});
    db.smile = null;
    db.docs = [{ type: 'utility_bill', verificationStatus: 'verified' }];
    expect((await getKycProgress('u1')).verifiedLevel).toBe(1);
  });
});
