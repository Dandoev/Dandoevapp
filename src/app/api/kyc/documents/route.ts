import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';

/**
 * GET /api/kyc/documents
 * The customer's uploaded identity documents and where each stands,
 * plus the verification state of their profile, phone and BVN, for the
 * "Verify your identity" checklist. File URLs are not returned.
 */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const userId = ctx.user.sub;
  const [docs, user] = await Promise.all([
    prisma.kycDocument.findMany({
      where: { userId },
      orderBy: { uploadedAt: 'desc' },
      select: { id: true, type: true, verificationStatus: true, uploadedAt: true, verifiedAt: true, rejectionReason: true },
    }),
    prisma.user.findUnique({
      where: { id: userId },
      select: { kycStatus: true, bvnVerified: true, isPhoneVerified: true, phone: true, address: true, state: true, dateOfBirth: true, monthlyIncome: true },
    }),
  ]);

  // Newest upload per type wins.
  const latest = new Map<string, (typeof docs)[number]>();
  for (const d of docs) if (!latest.has(d.type)) latest.set(d.type, d);

  return NextResponse.json({
    success: true,
    data: {
      kycStatus: user?.kycStatus ?? 'pending',
      profileComplete: !!(user?.address && user?.dateOfBirth),
      phoneVerified: user?.isPhoneVerified ?? false,
      phone: user?.phone ?? null,
      bvnVerified: user?.bvnVerified ?? false,
      address: user?.address ?? null,
      state: user?.state ?? null,
      documents: [...latest.values()].map((d) => ({
        id: d.id,
        type: d.type,
        status: d.verificationStatus,
        uploadedAt: d.uploadedAt.toISOString(),
        verifiedAt: d.verifiedAt?.toISOString() ?? null,
        rejectionReason: d.rejectionReason,
      })),
    },
  });
});
