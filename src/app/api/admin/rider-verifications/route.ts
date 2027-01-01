import { NextRequest, NextResponse } from 'next/server';
import { withRoles, getClientIp, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import type { RiderVerificationStatus } from '@prisma/client';

const REVIEWER_ROLES = ['super_admin', 'compliance_officer', 'operations_admin'];
const STATUSES: RiderVerificationStatus[] = ['pending', 'needs_info', 'verified', 'rejected', 'expired'];

/**
 * GET /api/admin/rider-verifications?status=pending
 * Rider verifications with links to the evidence (each opens through ./[id]/files), shown next to the
 * customer's BVN name and selfie so staff can compare them. Each view is audit-logged.
 */
export const GET = withRoles(REVIEWER_ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const param = new URL(req.url).searchParams.get('status') || 'pending';
  const status = STATUSES.includes(param as RiderVerificationStatus) ? (param as RiderVerificationStatus) : 'pending';

  try {
    const items = await prisma.riderVerification.findMany({
      where: { status },
      orderBy: { createdAt: 'asc' },
      take: 50,
      include: {
        platform: { select: { id: true, name: true, riderIdLabel: true, partnerCheckAvailable: true } },
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            email: true,
            phone: true,
            employmentStatus: true,
            workAreas: true,
            bvnVerified: true,
            bvnVerifications: {
              where: { status: { in: ['verified', 'review'] } },
              orderBy: { createdAt: 'desc' },
              take: 1,
              select: { bvnFullName: true },
            },
            kycDocuments: {
              where: { type: 'selfie' },
              orderBy: { uploadedAt: 'desc' },
              take: 1,
              select: { fileUrl: true },
            },
          },
        },
      },
    });

    const data = items.map((v) => {
      const fileUrl = (kind: string, stored?: string | null) => (stored ? `/api/admin/rider-verifications/${v.id}/files/${kind}` : null);
      const { user, profileScreenshotPath, activityScreenshotPath, recordingPath, ...rest } = v;
      return {
        ...rest,
        customer: {
          id: user.id,
          name: `${user.firstName} ${user.lastName}`.trim(),
          email: user.email,
          phone: user.phone,
          workType: user.employmentStatus,
          workAreas: user.workAreas,
          bvnVerified: user.bvnVerified,
          bvnName: user.bvnVerifications[0]?.bvnFullName ?? null,
          selfieUrl: fileUrl('selfie', user.kycDocuments[0]?.fileUrl),
        },
        evidence: {
          profileScreenshotUrl: fileUrl('profile', profileScreenshotPath),
          activityScreenshotUrl: fileUrl('activity', activityScreenshotPath),
          recordingUrl: fileUrl('recording', recordingPath),
        },
      };
    });

    if (data.length > 0) {
      await prisma.auditLog.create({
        data: {
          userId: ctx.user.sub,
          action: 'viewed_rider_verifications',
          resource: 'rider_verification',
          details: `Viewed ${data.length} ${status} rider verification(s).`,
          ipAddress: getClientIp(req),
        },
      });
    }

    return NextResponse.json({ success: true, data });
  } catch (error: any) {
    logger.error({ error: error.message, requestId: ctx.requestId }, 'Failed to list rider verifications');
    return NextResponse.json({ error: 'Failed to load rider verifications' }, { status: 500 });
  }
});
