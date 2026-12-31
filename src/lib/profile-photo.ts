// The selfie from a passed face check becomes the profile photo, if the customer has none yet.
import prisma from './prisma';
import logger from './logger';
import { deletePrivateFiles, uploadPrivateFile, viewableUrl } from './storage';

export const PROFILE_PHOTO_MAX_BYTES = 6 * 1024 * 1024;

/**
 * Save a copy of a verified selfie as the profile photo. `selfie` is the picture itself, or where
 * it is stored. Never replaces a photo the customer already has, and never throws: a missing
 * profile photo must not fail someone's identity check. Returns whether it was set.
 *
 * It is a separate private copy, so changing or removing the profile photo leaves the KYC selfie alone.
 */
export async function setProfilePhotoFromSelfie(userId: string, selfie: Buffer | string): Promise<boolean> {
  try {
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { profileImageUrl: true } });
    if (!user || user.profileImageUrl) return false;

    const buffer = typeof selfie === 'string' ? await download(selfie) : selfie;
    const { stored } = await uploadPrivateFile(buffer, `profile-photos/${userId}`, {
      allowed: ['image'], maxBytes: PROFILE_PHOTO_MAX_BYTES, label: 'Profile photo',
    });
    // Only if there is still none: they may have added their own while this one uploaded.
    const { count } = await prisma.user.updateMany({ where: { id: userId, profileImageUrl: null }, data: { profileImageUrl: stored } })
      .catch(async (error) => { await deletePrivateFiles([stored]); throw error; });
    if (count === 0) await deletePrivateFiles([stored]);
    return count > 0;
  } catch (error) {
    logger.warn({ userId, error: (error as Error).message }, 'Could not use the selfie as the profile photo');
    return false;
  }
}

async function download(stored: string): Promise<Buffer> {
  const url = await viewableUrl(stored);
  if (!url) throw new Error('The stored selfie could not be opened');
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`The stored selfie could not be read (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}
