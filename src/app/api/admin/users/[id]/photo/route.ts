import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { STAFF_ROLES } from '@/lib/admin-access';
import prisma from '@/lib/prisma';
import { viewableUrl } from '@/lib/storage';

/** Size of the initials image; UserAvatar recognises it and doesn't offer "view full size". */
const PLACEHOLDER = 96;

function initialsSvg(name: string) {
  const letters = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('').replace(/[^A-Z0-9]/g, '') || '•';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${PLACEHOLDER}" height="${PLACEHOLDER}" viewBox="0 0 96 96"><rect width="96" height="96" fill="#2D2A8C"/><text x="48" y="48" dy="0.35em" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-size="36" font-weight="700" fill="#FFFFFF">${letters}</text></svg>`;
}

/**
 * GET /api/admin/users/:id/photo  (any staff)
 * Redirects to a short-lived link to the customer's profile photo. With no photo it
 * returns their initials as a small image (not a 404), so pages don't fill with errors.
 * Used directly as an <img src>, so the photo stays in private storage.
 */
export const GET = withRoles(STAFF_ROLES, async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const user = await prisma.user.findUnique({ where: { id }, select: { profileImageUrl: true, firstName: true, lastName: true } });
  const url = await viewableUrl(user?.profileImageUrl, 3600);
  if (!url) {
    return new NextResponse(initialsSvg(`${user?.firstName ?? ''} ${user?.lastName ?? ''}`), {
      status: 200,
      headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'private, max-age=300', 'X-Content-Type-Options': 'nosniff' },
    });
  }
  return NextResponse.redirect(url, { status: 302, headers: { 'Cache-Control': 'private, max-age=600' } });
});
