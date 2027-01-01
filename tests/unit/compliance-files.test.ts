import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({ doc: vi.fn(), job: vi.fn(), guarantor: vi.fn(), view: vi.fn(), roles: [] as string[][] }));
vi.mock('@/lib/prisma', () => ({ default: { kycDocument: { findUnique: m.doc }, smileIdJob: { findUnique: m.job }, guarantor: { findUnique: m.guarantor } } }));
vi.mock('@/lib/storage', () => ({ viewableUrl: m.view, isPrivateFile: (s: string) => s.startsWith('private:') }));
vi.mock('@/lib/api-handler', () => ({
  withRoles: (roles: string[], h: (...a: unknown[]) => unknown) => { m.roles.push(roles); return h; },
}));

import { GET as doc } from '@/app/api/admin/kyc/[id]/file/route';
import { GET as face } from '@/app/api/admin/smile-id-jobs/[id]/files/[kind]/route';
import { GET as proof } from '@/app/api/admin/compliance/guarantor-proofs/[id]/file/route';
import { evidenceUrl } from '@/lib/evidence-file';

const open = (h: typeof doc, kind?: string) => h(new NextRequest('http://x/'), { params: Promise.resolve({ id: 'x1', kind }) });
beforeEach(() => {
  m.doc.mockReset().mockResolvedValue({ fileUrl: 'private:doc.pdf' });
  m.job.mockReset().mockResolvedValue({ idPhotoUrl: 'private:nimc.jpg', user: { kycDocuments: [{ fileUrl: 'private:selfie.jpg' }] } });
  m.guarantor.mockReset().mockResolvedValue({ addressProofUrl: 'private:bill.jpg' });
  m.view.mockReset().mockImplementation(async (s: string) => `https://files.test/${s.slice(8)}`);
});

describe('compliance files', () => {
  it('keeps each file to the staff who could already see its list', () => {
    expect(m.roles).toEqual([['super_admin', 'compliance_officer'], ['super_admin', 'compliance_officer'], ['super_admin', 'compliance_officer', 'finance_admin']]);
  });
  it.each([[doc, undefined, 'doc.pdf'], [face, 'selfie', 'selfie.jpg'], [face, 'id-photo', 'nimc.jpg'], [proof, undefined, 'bill.jpg']])('opens the right file through a new link (%#)', async (h, kind, file) => {
    const r = await open(h, kind);
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe(`https://files.test/${file}`);
    expect(r.headers.get('cache-control')).toBe('no-store');
  });
  it('says so when the file is gone or the kind is unknown', async () => {
    expect((await open(face, 'other')).status).toBe(404);
    for (const f of [m.doc, m.job, m.guarantor]) f.mockResolvedValue(null);
    for (const r of [await open(doc), await open(face, 'selfie'), await open(proof)]) expect(r.status).toBe(404);
  });
  it('sends only private files through the staff address', () => {
    expect(evidenceUrl('private:a.jpg', '/r')).toBe('/r');
    expect(evidenceUrl('https://old.test/a.jpg', '/r')).toBe('https://old.test/a.jpg');
    expect(evidenceUrl(null, '/r')).toBeNull();
  });
});
