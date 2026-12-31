import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ findUnique: vi.fn(), updateMany: vi.fn(), upload: vi.fn(), remove: vi.fn(), view: vi.fn() }));
vi.mock('@/lib/prisma', () => ({ default: { user: { findUnique: m.findUnique, updateMany: m.updateMany } } }));
vi.mock('@/lib/logger', () => ({ default: { warn: vi.fn() } }));
vi.mock('@/lib/storage', () => ({ uploadPrivateFile: m.upload, deletePrivateFiles: m.remove, viewableUrl: m.view }));

import { setProfilePhotoFromSelfie } from '@/lib/profile-photo';

const selfie = Buffer.from('selfie');
beforeEach(() => {
  vi.resetAllMocks();
  m.findUnique.mockResolvedValue({ profileImageUrl: null });
  m.updateMany.mockResolvedValue({ count: 1 });
  m.upload.mockResolvedValue({ stored: 'private:profile-photos/u1/a.jpg' });
});

describe('verified selfie as profile photo', () => {
  it('sets it when there is no photo yet', async () => {
    expect(await setProfilePhotoFromSelfie('u1', selfie)).toBe(true);
    expect(m.updateMany).toHaveBeenCalledWith({ where: { id: 'u1', profileImageUrl: null }, data: { profileImageUrl: 'private:profile-photos/u1/a.jpg' } });
  });
  it('keeps a photo the customer already has', async () => {
    m.findUnique.mockResolvedValue({ profileImageUrl: 'private:own.jpg' });
    expect(await setProfilePhotoFromSelfie('u1', selfie)).toBe(false);
    expect(m.upload).not.toHaveBeenCalled();
  });
  it('drops the copy if they added their own meanwhile', async () => {
    m.updateMany.mockResolvedValue({ count: 0 });
    expect(await setProfilePhotoFromSelfie('u1', selfie)).toBe(false);
    expect(m.remove).toHaveBeenCalledWith(['private:profile-photos/u1/a.jpg']);
  });
  it('never fails the identity check when storage is down', async () => {
    m.upload.mockRejectedValue(new Error('down'));
    expect(await setProfilePhotoFromSelfie('u1', selfie)).toBe(false);
  });
  it('reads a stored selfie (staff approval)', async () => {
    m.view.mockResolvedValue('https://files.test/s.jpg');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(selfie)));
    expect(await setProfilePhotoFromSelfie('u1', 'private:s.jpg')).toBe(true);
    expect(m.upload.mock.calls[0][0].equals(selfie)).toBe(true);
    vi.unstubAllGlobals();
  });
});
