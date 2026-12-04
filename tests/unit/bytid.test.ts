import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/integration-settings', () => ({ getSetting: async () => undefined }));

import { decideLevel2, bytidReference } from '@/lib/bytid';

const face = (status: 'matched' | 'not_matched' | 'unavailable', score = 90) => ({ status, score, liveness: 'passed' });

describe('Bytid Level 2 decision (live selfie + NIN face match)', () => {
  it('passes a found NIN whose NIMC photo matches the live selfie', () => {
    expect(decideLevel2({ status: 'verified', face_match: face('matched') }, false)).toEqual({ status: 'clear', reason: null });
  });
  it('clears a matching face even when the name or date of birth differs (name was matched at Level 1)', () => {
    expect(decideLevel2({ status: 'verified', face_match: face('matched') }, true)).toEqual({ status: 'clear', reason: null });
  });
  it('fails a face that does not match', () => {
    expect(decideLevel2({ status: 'verified', face_match: face('not_matched', 20) }, false)).toEqual({ status: 'block', reason: 'face_not_matched' });
  });
  it('fails a NIN that is not found', () => {
    expect(decideLevel2({ status: 'not_found', face_match: null }, false)).toEqual({ status: 'block', reason: 'nin_not_found' });
  });
  it('sends a record without a usable NIMC photo to staff', () => {
    expect(decideLevel2({ status: 'verified', face_match: face('unavailable') }, false).status).toBe('attention');
  });
  it('treats a registry outage as a retryable error, not a rejection', () => {
    expect(decideLevel2({ status: 'failed', face_match: null }, false)).toEqual({ status: 'error', reason: 'registry_unavailable' });
  });
});

describe('Bytid references', () => {
  it('only uses allowed characters and stays within 100 characters', () => {
    expect(bytidReference('l2', '3f2a-b9!@#')).toBe('l2_3f2a-b9');
    expect(bytidReference('l3', 'x'.repeat(200))).toHaveLength(100);
  });
});
