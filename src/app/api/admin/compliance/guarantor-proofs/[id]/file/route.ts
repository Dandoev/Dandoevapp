import { NextRequest } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { openEvidence } from '@/lib/evidence-file';
import prisma from '@/lib/prisma';

/** GET /api/admin/compliance/guarantor-proofs/:id/file: a guarantor's proof of address, through a new short-lived link. */
export const GET = withRoles(['super_admin', 'compliance_officer', 'finance_admin'], async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const g = await prisma.guarantor.findUnique({ where: { id }, select: { addressProofUrl: true } });
  return openEvidence(g?.addressProofUrl);
});
