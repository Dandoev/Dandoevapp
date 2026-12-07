import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { STAFF_ROLES } from '@/lib/admin-access';
import prisma from '@/lib/prisma';
import { viewableUrl } from '@/lib/storage';

/**
 * GET /api/admin/users/:id/photo  (any staff)
 * Redirects to a short-lived link to the customer's profile photo; 404 if they have none.
 * Used directly as an <img src>, so the photo stays in private storage.
 */
export const GET = withRoles(STAFF_ROLES, async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const user = await prisma.user.findUnique({ where: { id }, select: { profileImageUrl: true } });
  const url = await viewableUrl(user?.profileImageUrl, 3600);
  if (!url) return new NextResponse(null, { status: 404, headers: { 'Cache-Control': 'private, max-age=120' } });
  return NextResponse.redirect(url, { status: 302, headers: { 'Cache-Control': 'private, max-age=600' } });
});
