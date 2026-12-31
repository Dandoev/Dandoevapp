import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import { viewableUrl } from '@/lib/storage';
import logger from '@/lib/logger';
import { VerificationStatus } from '@prisma/client';

/**
 * GET /api/admin/kyc — List documents for verification
 */
export const GET = withRoles(
  ['super_admin', 'compliance_officer'],
  async (req: NextRequest, ctx: ApiContext) => {
    const { searchParams } = new URL(req.url);
    const status = searchParams.get('status') as VerificationStatus | null;
    const userId = searchParams.get('userId');

    try {
      const documents = await prisma.kycDocument.findMany({
        where: {
          ...(status && { verificationStatus: status }),
          ...(userId && { userId }),
          user: { NOT: { email: { endsWith: '@deleted.invalid' } } }, // nothing to review on a deleted account
        },
        include: {
          user: {
            select: { firstName: true, lastName: true, email: true },
          },
        },
        orderBy: { uploadedAt: 'desc' },
        take: 100,
      });

      // Private documents get short-lived links; older public URLs pass through unchanged.
      const data = await Promise.all(
        documents.map(async (d) => ({ ...d, fileUrl: (await viewableUrl(d.fileUrl)) ?? '' }))
      );

      return NextResponse.json({ success: true, data });
    } catch (error) {
      logger.error({ error }, 'Failed to fetch KYC documents');
      return NextResponse.json({ error: 'Failed' }, { status: 500 });
    }
  }
);
