import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, withValidation, type ApiContext } from '@/lib/api-handler';
import { RIDER_VERIFICATION_VALID_MONTHS } from '@/lib/kyc-levels';
import { enqueueNotification } from '@/lib/queue';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const reviewSchema = z
  .object({
    action: z.enum(['approve', 'reject', 'request_info']),
    reason: z.string().max(1000).trim().optional(), // shown to the rider (reject / request_info)
    notes: z.string().max(2000).trim().optional(),  // internal only
  })
  .refine((d) => d.action === 'approve' || !!d.reason, {
    message: 'Tell the rider why, so they know what to fix',
    path: ['reason'],
  });

type Context = ApiContext & { validatedBody: z.infer<typeof reviewSchema> };

/**
 * PATCH /api/admin/rider-verifications/[id]  { action, reason?, notes? }
 *   approve      → verified for RIDER_VERIFICATION_VALID_MONTHS months
 *   reject       → rider sees the reason and can submit again
 *   request_info → rider is asked for clearer or more recent evidence
 */
export const PATCH = withRoles(
  ['super_admin', 'compliance_officer', 'operations_admin'],
  withValidation(reviewSchema, async (req: NextRequest, ctx: Context) => {
    const { id } = await ctx.params;
    const { action, reason, notes } = ctx.validatedBody;
    const log = logger.child({ requestId: ctx.requestId, route: 'admin/rider-verifications/[id]', verificationId: id });

    try {
      const v = await prisma.riderVerification.findUnique({
        where: { id },
        include: { platform: { select: { name: true } } },
      });
      if (!v) return NextResponse.json({ error: 'Verification not found' }, { status: 404 });
      if (v.status !== 'pending') {
        return NextResponse.json({ error: `This verification is ${v.status.replace('_', ' ')}, not awaiting review.` }, { status: 409 });
      }

      const now = new Date();
      const expiresAt = new Date(now);
      expiresAt.setMonth(expiresAt.getMonth() + RIDER_VERIFICATION_VALID_MONTHS);

      const status = action === 'approve' ? 'verified' : action === 'reject' ? 'rejected' : 'needs_info';

      await prisma.$transaction(async (tx) => {
        await tx.riderVerification.update({
          where: { id },
          data: {
            status,
            reviewedBy: ctx.user.sub,
            reviewedAt: now,
            reviewerNotes: notes ?? null,
            rejectionReason: action === 'approve' ? null : reason,
            ...(action === 'approve' ? { verifiedAt: now, expiresAt } : {}),
          },
        });
        await tx.auditLog.create({
          data: {
            userId: ctx.user.sub,
            action: `rider_verification_${status}`,
            resource: 'rider_verification',
            resourceId: id,
            details: `${v.platform.name} rider verification for user ${v.userId}: ${status}. ${reason || ''}`.trim(),
          },
        });
      });

      const message =
        action === 'approve'
          ? `You're verified as a ${v.platform.name} rider. You can continue your application.`
          : action === 'reject'
            ? `We couldn't verify you as a ${v.platform.name} rider: ${reason}`
            : `We need a little more from you to verify your ${v.platform.name} account: ${reason}`;

      await enqueueNotification({
        userId: v.userId,
        type: `rider_verification_${status}`,
        title: action === 'approve' ? 'Rider verification approved' : 'Rider verification update',
        message,
        channels: ['email', 'push'],
      }).catch((err) => log.error({ error: err.message }, 'Failed to queue rider verification notice'));

      return NextResponse.json({ success: true, data: { status } });
    } catch (error: any) {
      log.error({ error: error.message }, 'Failed to review rider verification');
      return NextResponse.json({ error: 'Failed to update the verification' }, { status: 500 });
    }
  })
);
