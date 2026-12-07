import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { deletePrivateFiles, uploadPrivateFile, UploadRejectedError, viewableUrl } from '@/lib/storage';

const MAX_BYTES = 6 * 1024 * 1024;

/** GET /api/user/photo — a short-lived link to your profile photo ({ url: null } if none). */
export const GET = withAuth(async (_req: NextRequest, ctx: ApiContext) => {
  const user = await prisma.user.findUnique({ where: { id: ctx.user.sub }, select: { profileImageUrl: true } });
  return NextResponse.json({ success: true, data: { url: await viewableUrl(user?.profileImageUrl, 3600) } });
});

/**
 * POST /api/user/photo (multipart "file") — set your profile photo.
 * Kept in private storage (it's a picture of you): only you and DandoEV staff can see it.
 */
export const POST = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const rl = await checkRateLimit(`profile-photo:${ctx.user.sub}`, { maxRequests: 10, windowSeconds: 3600 });
  if (!rl.allowed) return rateLimitResponse(rl);

  const form = await req.formData().catch(() => null);
  const file = form?.get('file');
  if (!file || typeof file === 'string' || file.size === 0) return NextResponse.json({ error: 'Choose a photo.' }, { status: 400 });

  try {
    const { stored } = await uploadPrivateFile(Buffer.from(await file.arrayBuffer()), `profile-photos/${ctx.user.sub}`, { allowed: ['image'], maxBytes: MAX_BYTES, label: 'Profile photo' });
    const before = await prisma.user.findUnique({ where: { id: ctx.user.sub }, select: { profileImageUrl: true } });
    await prisma.user.update({ where: { id: ctx.user.sub }, data: { profileImageUrl: stored } });
    if (before?.profileImageUrl && before.profileImageUrl !== stored) await deletePrivateFiles([before.profileImageUrl]);
    return NextResponse.json({ success: true, data: { url: await viewableUrl(stored, 3600) } });
  } catch (error) {
    if (error instanceof UploadRejectedError) return NextResponse.json({ error: error.message }, { status: 400 });
    logger.error({ userId: ctx.user.sub, error: (error as Error).message }, 'Profile photo upload failed');
    return NextResponse.json({ error: 'We could not save your photo. Please try again.' }, { status: 500 });
  }
});

/** DELETE /api/user/photo — remove your profile photo. */
export const DELETE = withAuth(async (_req: NextRequest, ctx: ApiContext) => {
  const user = await prisma.user.findUnique({ where: { id: ctx.user.sub }, select: { profileImageUrl: true } });
  if (user?.profileImageUrl) {
    await prisma.user.update({ where: { id: ctx.user.sub }, data: { profileImageUrl: null } });
    await deletePrivateFiles([user.profileImageUrl]);
  }
  return NextResponse.json({ success: true });
});
