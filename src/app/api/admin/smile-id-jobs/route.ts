import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { viewableUrl } from '@/lib/storage';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import type { SmileIdJobStatus } from '@prisma/client';

const STATUSES: SmileIdJobStatus[] = ['attention', 'block', 'clear', 'error', 'initiated'];

/**
 * GET /api/admin/smile-id-jobs?status=attention
 * Automatic Mono Prove face + NIN check results that need a person:
 * borderline face match, or a name / date of birth mismatch.
 */
export const GET = withRoles(['super_admin', 'compliance_officer'], async (req: NextRequest, ctx: ApiContext) => {
  const param = new URL(req.url).searchParams.get('status') || 'attention';
  const status = STATUSES.includes(param as SmileIdJobStatus) ? (param as SmileIdJobStatus) : 'attention';

  try {
    const jobs = await prisma.smileIdJob.findMany({
      where: { status, ...(status === 'attention' ? { reviewOutcome: null } : {}), user: { NOT: { email: { endsWith: '@deleted.invalid' } } } },
      orderBy: { completedAt: 'desc' },
      take: 100,
      include: {
        user: {
          select: {
            firstName: true,
            lastName: true,
            email: true,
            dateOfBirth: true,
            kycDocuments: { where: { type: 'selfie' }, orderBy: { uploadedAt: 'desc' }, take: 1, select: { fileUrl: true } },
            bvnVerifications: {
              where: { status: { in: ['verified', 'review'] } },
              orderBy: { createdAt: 'desc' },
              take: 1,
              select: { bvnFullName: true, bvnDob: true },
            },
          },
        },
      },
    });

    const data = await Promise.all(
      jobs.map(async ({ user, idPhotoUrl, ...job }) => ({
        ...job,
        idPhotoUrl: await viewableUrl(idPhotoUrl),
        customer: {
          name: `${user.firstName} ${user.lastName}`.trim(),
          email: user.email,
          bvnName: user.bvnVerifications[0]?.bvnFullName ?? null,
          bvnDob: user.bvnVerifications[0]?.bvnDob ?? null,
          selfieUrl: await viewableUrl(user.kycDocuments[0]?.fileUrl),
        },
      }))
    );
    return NextResponse.json({ success: true, data });
  } catch (error: any) {
    logger.error({ error: error.message, requestId: ctx.requestId }, 'Failed to list Smile ID jobs');
    return NextResponse.json({ error: 'Failed to load Smile ID results' }, { status: 500 });
  }
});
