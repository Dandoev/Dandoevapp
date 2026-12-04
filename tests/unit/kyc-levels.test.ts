import { describe, it, expect, vi, beforeEach } from 'vitest';

// A fake database: each test describes one customer's situation.
const db = {
  user: null as null | { bvnVerified: boolean; ninNumber: string | null; ninVerified?: boolean },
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

beforeEach(() => {
  db.user = { bvnVerified: false, ninNumber: null };
  db.riders = [];
  db.bvn = null;
  db.docs = [];
  db.smile = null;
  db.address = null;
});

describe('verification journey: rider → Level 1 → Level 2 → Level 3', () => {
  it('a new customer starts with rider verification and every level locked', async () => {
    const p = await getKycProgress('u1');
    expect(p.nextStep).toBe('rider');
    expect(p.verifiedLevel).toBe(0);
    expect(stageBlockedReason(p, 'level1')).toMatch(/delivery company/i);
    expect(stageBlockedReason(p, 'level2')).toMatch(/delivery company/i);
  });

  it('a submitted (pending) rider verification unlocks Level 1 but not Level 2', async () => {
    db.riders = [rider('pending')];
    const p = await getKycProgress('u1');
    expect(p.rider.state).toBe('pending');
    expect(p.riderVerified).toBe(false);
    expect(stageBlockedReason(p, 'level1')).toBeNull();
    expect(stageBlockedReason(p, 'level2')).toMatch(/BVN/);
  });

  it('an expired rider verification no longer counts', async () => {
    db.riders = [rider('verified', past)];
    const p = await getKycProgress('u1');
    expect(p.rider.state).toBe('expired');
    expect(p.riderVerified).toBe(false);
    expect(p.nextStep).toBe('rider');
  });

  it('Level 1 is the BVN; the NIN belongs to Level 2', async () => {
    db.riders = [rider('verified')];
    db.user = { bvnVerified: true, ninNumber: null, ninVerified: false };
    const p = await getKycProgress('u1');
    expect(p.level1).toMatchObject({ state: 'verified', bvn: 'verified', nin: 'not_started' });
    expect(p.level2.state).toBe('not_started');
    expect(p.nextStep).toBe('level2');
  });

  it('a NIN on its own does not submit Level 2: the selfie is needed', async () => {
    db.riders = [rider('verified')];
    db.user = { bvnVerified: true, ninNumber: 'enc:v1:x', ninVerified: true };
    const p = await getKycProgress('u1');
    expect(p.level2.state).toBe('not_started');
    expect(p.nextStep).toBe('level2');
    expect(stageBlockedReason(p, 'level3')).toMatch(/NIN and take your selfie/);
  });

  it('a Bytid live selfie matched to the NIN completes Level 2 without an ID card photo', async () => {
    db.riders = [rider('verified')];
    db.user = { bvnVerified: true, ninNumber: 'enc:v1:x', ninVerified: true };
    db.smile = { status: 'clear', submittedAt: new Date(), reviewOutcome: null, provider: 'bytid' };
    const p = await getKycProgress('u1');
    expect(p.level2).toMatchObject({ state: 'verified', selfie: 'verified', idDocument: 'not_started' });
    expect(p.verifiedLevel).toBe(2);
  });

  it('Level 1 is verified once the BVN check passes', async () => {
    db.riders = [rider('verified')];
    db.user = { bvnVerified: true, ninNumber: null, ninVerified: false };
    const p = await getKycProgress('u1');
    expect(p.level1.state).toBe('verified');
    expect(p.verifiedLevel).toBe(1);
    expect(p.nextStep).toBe('level2');
  });

  it('a BVN mismatch awaiting staff review counts as submitted, not verified', async () => {
    db.riders = [rider('verified')];
    db.bvn = { status: 'review', ninMatched: null };
    const p = await getKycProgress('u1');
    expect(p.level1.state).toBe('pending');
    expect(p.verifiedLevel).toBe(0);
    expect(stageBlockedReason(p, 'level2')).toBeNull();
  });

  it('Smile ID "clear" completes all of Level 2 at once', async () => {
    db.riders = [rider('verified')];
    db.user = { bvnVerified: true, ninNumber: 'enc:v1:x', ninVerified: true };
    db.smile = { status: 'clear', submittedAt: new Date(), reviewOutcome: null };
    db.docs = [{ type: 'national_id', verificationStatus: 'verified' }];
    const p = await getKycProgress('u1');
    expect(p.level2).toMatchObject({ state: 'verified', nin: 'verified', idDocument: 'verified', selfie: 'verified', method: 'smile_id' });
    expect(p.verifiedLevel).toBe(2);
    expect(stageBlockedReason(p, 'level3')).toBeNull();
  });

  it('a Bytid live selfie + NIN match completes Level 2 and is labelled as Bytid', async () => {
    db.riders = [rider('verified')];
    db.user = { bvnVerified: true, ninNumber: 'enc:v1:x', ninVerified: true };
    db.smile = { status: 'clear', submittedAt: new Date(), reviewOutcome: null, provider: 'bytid' };
    db.docs = [{ type: 'national_id', verificationStatus: 'verified' }];
    const p = await getKycProgress('u1');
    expect(p.level2).toMatchObject({ state: 'verified', method: 'bytid' });
    expect(p.verifiedLevel).toBe(2);
  });

  it('a Bytid result waiting for staff counts as submitted', async () => {
    db.riders = [rider('verified')];
    db.user = { bvnVerified: true, ninNumber: null, ninVerified: true };
    db.smile = { status: 'attention', submittedAt: new Date(), reviewOutcome: null, provider: 'bytid' };
    db.docs = [{ type: 'national_id', verificationStatus: 'pending' }];
    const p = await getKycProgress('u1');
    expect(p.level2.state).toBe('pending');
    expect(stageBlockedReason(p, 'level3')).toBeNull();
  });

  it('a started-but-unfinished Smile ID check does not count', async () => {
    db.riders = [rider('verified')];
    db.user = { bvnVerified: true, ninNumber: null, ninVerified: true };
    db.smile = { status: 'initiated', submittedAt: null, reviewOutcome: null };
    const p = await getKycProgress('u1');
    expect(p.level2.state).toBe('not_started');
    expect(stageBlockedReason(p, 'level3')).toMatch(/NIN and take your selfie/);
  });

  it('a failed Smile ID check falls back to manual upload', async () => {
    db.riders = [rider('verified')];
    db.user = { bvnVerified: true, ninNumber: 'enc:v1:x', ninVerified: true };
    db.smile = { status: 'block', submittedAt: new Date(), reviewOutcome: null };
    expect((await getKycProgress('u1')).level2.state).toBe('rejected');

    db.docs = [{ type: 'national_id', verificationStatus: 'verified' }, { type: 'selfie', verificationStatus: 'pending' }];
    const p = await getKycProgress('u1');
    expect(p.level2.state).toBe('pending');
    expect(p.level2.method).toBe('smile_id'); // still records that Smile ID was tried
  });

  it('manual Level 2 needs the NIN and selfie verified', async () => {
    db.riders = [rider('verified')];
    db.user = { bvnVerified: true, ninNumber: 'enc:v1:x', ninVerified: true };
    db.bvn = { status: 'verified', ninMatched: true };
    db.docs = [{ type: 'passport', verificationStatus: 'verified' }, { type: 'selfie', verificationStatus: 'pending' }];
    expect((await getKycProgress('u1')).level2.state).toBe('pending');

    db.docs = [{ type: 'passport', verificationStatus: 'verified' }, { type: 'selfie', verificationStatus: 'verified' }];
    expect((await getKycProgress('u1')).level2.state).toBe('verified');
  });

  it('Level 3 is verified by a clean Bytid address check', async () => {
    db.riders = [rider('verified')];
    db.user = { bvnVerified: true, ninNumber: 'enc:v1:x', ninVerified: true };
    db.smile = { status: 'clear', submittedAt: new Date(), reviewOutcome: null };
    db.docs = [{ type: 'national_id', verificationStatus: 'verified' }];
    db.address = { status: 'verified', isFlagged: false, reviewOutcome: null };
    const p = await getKycProgress('u1');
    expect(p.level3).toMatchObject({ state: 'verified', method: 'visit' });
    expect(p.verifiedLevel).toBe(3);
    expect(p.nextStep).toBe('complete');
  });

  it('a flagged visit waits for staff; approval completes Level 3', async () => {
    db.riders = [rider('verified')];
    db.user = { bvnVerified: true, ninNumber: 'enc:v1:x', ninVerified: true };
    db.smile = { status: 'clear', submittedAt: new Date(), reviewOutcome: null };
    db.docs = [{ type: 'national_id', verificationStatus: 'verified' }];
    db.address = { status: 'verified', isFlagged: true, reviewOutcome: null };
    expect((await getKycProgress('u1')).level3.state).toBe('pending');
    db.address = { status: 'verified', isFlagged: true, reviewOutcome: 'approved' };
    expect((await getKycProgress('u1')).verifiedLevel).toBe(3);
  });

  it('"unable to verify" asks the customer to rebook or upload a bill', async () => {
    db.riders = [rider('verified')];
    db.user = { bvnVerified: true, ninNumber: 'enc:v1:x', ninVerified: true };
    db.smile = { status: 'clear', submittedAt: new Date(), reviewOutcome: null };
    db.docs = [{ type: 'national_id', verificationStatus: 'verified' }];
    db.address = { status: 'unable_to_verify', isFlagged: false, reviewOutcome: null };
    expect((await getKycProgress('u1')).level3.state).toBe('needs_info');

    db.docs = [{ type: 'utility_bill', verificationStatus: 'verified' }];
    expect((await getKycProgress('u1')).level3.state).toBe('verified');
  });

  it('levels count only in order: Level 3 without Level 2 is still verified level 1', async () => {
    db.riders = [rider('verified')];
    db.user = { bvnVerified: true, ninNumber: null, ninVerified: true };
    db.address = { status: 'verified', isFlagged: false, reviewOutcome: null };
    expect((await getKycProgress('u1')).verifiedLevel).toBe(1);
  });
});
