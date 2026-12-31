import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, withValidation, type ApiContext } from '@/lib/api-handler';
import { enqueueNotification } from '@/lib/queue';
import { setProfilePhotoFromSelfie } from '@/lib/profile-photo';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const reviewSchema = z.object({
  action: z.enum(['approve', 'reject']),
  notes: z.string().max(1000).trim().optional(),
});

type Context = ApiContext & { validatedBody: z.infer<typeof reviewSchema> };

/**
 * PATCH /api/admin/smile-id-jobs/[id]  { action, notes? }
 * Resolve a Smile ID result flagged for attention. Approving completes Level 2.
 */
export const PATCH = withRoles(
  ['super_admin', 'compliance_officer'],
  withValidation(reviewSchema, async (req: NextRequest, ctx: Context) => {
    const { id } = await ctx.params;
    const { action, notes } = ctx.validatedBody;

    try {
      const job = await prisma.smileIdJob.findUnique({ where: { id } });
      if (!job) return NextResponse.json({ error: 'Result not found' }, { status: 404 });
      if (job.status !== 'attention' || job.reviewOutcome) {
        return NextResponse.json({ error: 'This result is not waiting for review.' }, { status: 409 });
      }

      await prisma.$transaction(async (tx) => {
        await tx.smileIdJob.update({
          where: { id },
          data: { reviewOutcome: action === 'approve' ? 'approved' : 'rejected', reviewedBy: ctx.user.sub, reviewedAt: new Date() },
        });
        // The selfie stored by the automatic check follows the decision.
        await tx.kycDocument.updateMany({
          where: { userId: job.userId, type: 'selfie', fileName: { in: ['smile-id-selfie.jpg', 'face-check-selfie.jpg', `selfie_dojah_${id}`] }, verificationStatus: 'pending' },
          data: { verificationStatus: action === 'approve' ? 'verified' : 'rejected', verifiedBy: ctx.user.sub, verifiedAt: new Date() },
        });
        await tx.auditLog.create({
          data: {
            userId: ctx.user.sub,
            action: action === 'approve' ? 'mono_prove_review_approved' : 'mono_prove_review_rejected',
            resource: 'smile_id_job',
            resourceId: id,
            details: `${job.provider === 'dojah' ? 'Dojah' : 'Mono'} face check result for user ${job.userId} ${action === 'approve' ? 'approved' : 'rejected'} after review. ${notes || ''}`.trim(),
          },
        });
      });

      if (action === 'approve') {
        const selfie = await prisma.kycDocument.findFirst({
          where: { userId: job.userId, type: 'selfie', fileName: `selfie_dojah_${id}`, verificationStatus: 'verified' },
          select: { fileUrl: true },
        });
        if (selfie) await setProfilePhotoFromSelfie(job.userId, selfie.fileUrl);
      }

      await enqueueNotification({
        userId: job.userId,
        type: action === 'approve' ? 'smile_id_clear' : 'smile_id_block',
        title: 'Identity verification update',
        message:
          action === 'approve'
            ? 'Your NIN and face verification is complete. You can continue your application.'
            : 'We could not confirm your identity from your selfie. Please try again or upload your ID instead.',
        channels: ['push'],
      }).catch(() => null);

      return NextResponse.json({ success: true });
    } catch (error: any) {
      logger.error({ error: error.message, requestId: ctx.requestId }, 'Failed to review Smile ID result');
      return NextResponse.json({ error: 'Failed to update the result' }, { status: 500 });
    }
  })
);
