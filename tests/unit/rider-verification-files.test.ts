import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

const m = vi.hoisted(() => ({ find: vi.fn(), view: vi.fn(), roles: [] as string[] }));
vi.mock('@/lib/prisma', () => ({ default: { riderVerification: { findUnique: m.find } } }));
vi.mock('@/lib/storage', () => ({ viewableUrl: m.view, isPrivateFile: (s: string) => s.startsWith('private:') }));
vi.mock('@/lib/api-handler', () => ({
  withRoles: (roles: string[], h: any) => { m.roles = roles; return (req: any, c: any) => h(req, { params: c.params }); },
}));

import { GET } from '@/app/api/admin/rider-verifications/[id]/files/[kind]/route';

const open = (kind: string) => GET(new NextRequest('http://x/'), { params: Promise.resolve({ id: 'v1', kind }) });
beforeEach(() => {
  m.find.mockReset().mockResolvedValue({ activityScreenshotPath: 'private:a.jpg', profileScreenshotPath: null, recordingPath: 'private:r.mp4', user: { kycDocuments: [{ fileUrl: 'private:s.jpg' }] } });
  m.view.mockReset().mockImplementation(async (s: string) => `https://files.test/${s.slice(8)}?n=${m.view.mock.calls.length}`);
});

describe('rider evidence files', () => {
  it('is only for staff who review riders', () => {
    expect(m.roles).toEqual(['super_admin', 'compliance_officer', 'operations_admin']);
  });
  it.each([['activity', 'a.jpg'], ['recording', 'r.mp4'], ['selfie', 's.jpg']])('opens the %s', async (kind, file) => {
    const r = await open(kind);
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toContain(`https://files.test/${file}`);
  });
  it('makes a new link every time and never lets the browser keep an old one', async () => {
    const [a, b] = [await open('activity'), await open('activity')];
    expect(a.headers.get('location')).not.toBe(b.headers.get('location'));
    expect(a.headers.get('cache-control')).toBe('no-store');
  });
  it('says so plainly when there is no such file', async () => {
    for (const kind of ['profile', 'constructor']) expect((await open(kind)).status).toBe(404);
    m.find.mockResolvedValue(null);
    expect((await open('activity')).status).toBe(404);
    expect(m.view).not.toHaveBeenCalled();
  });
  it('reports storage trouble', async () => {
    m.view.mockResolvedValue(null);
    expect((await open('activity')).status).toBe(502);
  });
});
