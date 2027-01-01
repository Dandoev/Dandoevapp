import { NextRequest } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { openEvidence } from '@/lib/evidence-file';
import prisma from '@/lib/prisma';

/** GET /api/admin/kyc/:id/file: opens a customer's uploaded document through a new short-lived link. */
export const GET = withRoles(['super_admin', 'compliance_officer'], async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const doc = await prisma.kycDocument.findUnique({ where: { id }, select: { fileUrl: true } });
  return openEvidence(doc?.fileUrl);
});
