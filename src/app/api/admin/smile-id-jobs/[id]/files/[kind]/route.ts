import { NextRequest } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { openEvidence } from '@/lib/evidence-file';
import prisma from '@/lib/prisma';

/** GET /api/admin/smile-id-jobs/:id/files/:kind (selfie | id-photo): a face check photo, through a new short-lived link. */
export const GET = withRoles(['super_admin', 'compliance_officer'], async (_req: NextRequest, ctx: ApiContext) => {
  const { id, kind } = await ctx.params;
  const job = await prisma.smileIdJob.findUnique({
    where: { id },
    select: {
      idPhotoUrl: true,
      user: { select: { kycDocuments: { where: { type: 'selfie' }, orderBy: { uploadedAt: 'desc' }, take: 1, select: { fileUrl: true } } } },
    },
  });
  return openEvidence(kind === 'id-photo' ? job?.idPhotoUrl : kind === 'selfie' ? job?.user.kycDocuments[0]?.fileUrl : null);
});
