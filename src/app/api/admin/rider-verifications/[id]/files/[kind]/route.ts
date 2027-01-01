import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { viewableUrl } from '@/lib/storage';
import prisma from '@/lib/prisma';

const message = (text: string, status: number) =>
  new NextResponse(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });

/**
 * GET /api/admin/rider-verifications/:id/files/:kind   kind = activity | profile | recording | selfie
 * Opens one piece of evidence: each request redirects to a new short-lived link, so files
 * still open when the admin page has been on screen for longer than a link lasts.
 */
export const GET = withRoles(['super_admin', 'compliance_officer', 'operations_admin'], async (_req: NextRequest, ctx: ApiContext) => {
  const { id, kind } = await ctx.params;
  const v = await prisma.riderVerification.findUnique({
    where: { id },
    select: {
      activityScreenshotPath: true,
      profileScreenshotPath: true,
      recordingPath: true,
      user: { select: { kycDocuments: { where: { type: 'selfie' }, orderBy: { uploadedAt: 'desc' }, take: 1, select: { fileUrl: true } } } },
    },
  });
  const files = new Map<string, string | null | undefined>([
    ['activity', v?.activityScreenshotPath],
    ['profile', v?.profileScreenshotPath],
    ['recording', v?.recordingPath],
    ['selfie', v?.user.kycDocuments[0]?.fileUrl],
  ]);
  const stored = files.get(kind);
  if (!stored) return message('This file is no longer available. The rider may have sent a newer one: refresh the dashboard.', 404);

  const url = await viewableUrl(stored);
  if (!url) return message('The file could not be opened right now. Please try again.', 502);
  return NextResponse.redirect(url, { status: 302, headers: { 'Cache-Control': 'no-store' } });
});
