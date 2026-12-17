import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, withValidation, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import { decryptField } from '@/lib/field-encryption';
import { identityHash, identityTakenByOther } from '@/lib/identity-uniqueness';
import logger from '@/lib/logger';

const REVIEWER_ROLES = ['super_admin', 'compliance_officer'];

const reviewSchema = z.object({
  action: z.enum(['approve', 'reject']),
  notes: z.string().max(1000).trim().optional(),
});

type Context = ApiContext & { validatedBody: z.infer<typeof reviewSchema> };

/**
 * PATCH /api/admin/bvn-verifications/[id]  { action: 'approve' | 'reject', notes? }
 * Resolve a BVN check that needed review. Approving marks the customer's BVN as verified.
 */
export const PATCH = withRoles(
  REVIEWER_ROLES,
  withValidation(reviewSchema, async (req: NextRequest, ctx: Context) => {
    const { id } = await ctx.params;
    const { action, notes } = ctx.validatedBody;

    try {
      const v = await prisma.bvnVerification.findUnique({ where: { id } });
      if (!v) return NextResponse.json({ error: 'Verification not found' }, { status: 404 });
      // A watch-listed BVN the app refused can also be decided here (approving = whitelisting it).
      const refusedWatchListed = v.status === 'failed' && v.watchListed && !v.reviewedAt;
      if (v.status !== 'review' && !refusedWatchListed) {
        return NextResponse.json({ error: `This verification is ${v.status}, not awaiting review.` }, { status: 409 });
      }
      const plainBvn = (() => { try { return decryptField(v.bvnEncrypted); } catch { return null; } })();
      if (action === 'approve' && plainBvn && (await identityTakenByOther(v.userId, 'bvn', plainBvn))) {
        return NextResponse.json({ error: 'This BVN is already verified on another DandoEV account. Reset KYC on, or delete, that account first.' }, { status: 409 });
      }

      await prisma.$transaction(async (tx) => {
        await tx.bvnVerification.update({
          where: { id },
          data: {
            status: action === 'approve' ? 'verified' : 'failed',
            ...(action === 'approve' && refusedWatchListed ? { failureReason: [v.failureReason, `Approved by staff despite the watch-list${notes ? `: ${notes}` : ''}`].filter(Boolean).join('; ') } : {}),
            reviewedBy: ctx.user.sub,
            reviewedAt: new Date(),
            ...(action === 'reject' ? { failureReason: [v.failureReason, notes && `Rejected: ${notes}`].filter(Boolean).join('; ') } : {}),
          },
        });

        await tx.user.update({
          where: { id: v.userId },
          data: action === 'approve'
            ? { bvn: v.bvnEncrypted, bvnVerified: true, bvnVerifiedAt: new Date(), ...(plainBvn ? { bvnHash: identityHash('bvn', plainBvn) } : {}) }
            : { bvnVerified: false, bvn: null, bvnHash: null },
        });

        // Keep open loan applications in step with the decision.
        if (action === 'approve') {
          await tx.loan.updateMany({
            where: { userId: v.userId, status: { in: ['pending', 'under_review'] } },
            data: { kycVerified: true },
          });
        }

        await tx.auditLog.create({
          data: {
            userId: ctx.user.sub,
            action: action === 'approve' ? 'bvn_review_approved' : 'bvn_review_rejected',
            resource: 'bvn_verification',
            resourceId: id,
            details: `BVN ending ${v.bvnLast4} for user ${v.userId} ${action === 'approve' ? 'approved' : 'rejected'} after review${refusedWatchListed ? ' (it is watch-listed; approving whitelists it for DandoEV)' : ''}. ${notes || ''}`.trim(),
          },
        });
      });

      return NextResponse.json({ success: true });
    } catch (error: any) {
      logger.error({ error: error.message, requestId: ctx.requestId }, 'Failed to review BVN verification');
      return NextResponse.json({ error: 'Failed to update the verification' }, { status: 500 });
    }
  })
);
