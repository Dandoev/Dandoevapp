import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, withValidation, type ApiContext } from '@/lib/api-handler';
import { enqueueNotification } from '@/lib/queue';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const actionSchema = z.object({
  action: z.enum(['approve', 'reject']),
  notes: z.string().max(1000).trim().optional(),
});

type Context = ApiContext & { validatedBody: z.infer<typeof actionSchema> };

/**
 * PATCH /api/admin/address-verifications/[id]  { action: 'approve' | 'reject', notes? }
 * Resolve a flagged or negative Mono address result.
 */
export const PATCH = withRoles(
  ['super_admin', 'compliance_officer'],
  withValidation(actionSchema, async (_req: NextRequest, ctx: Context) => {
    const { id } = await ctx.params;
    const { action, notes } = ctx.validatedBody;
    const log = logger.child({ requestId: ctx.requestId, route: 'admin/address-verifications/[id]', verificationId: id });

    try {
      const v = await prisma.addressVerification.findUnique({ where: { id } });
      if (!v) return NextResponse.json({ error: 'Address verification not found' }, { status: 404 });

      if (v.status === 'requested' || v.reviewOutcome) {
        return NextResponse.json({ error: 'This address check is not waiting for review.' }, { status: 409 });
      }

      await prisma.$transaction(async (tx) => {
        await tx.addressVerification.update({
          where: { id },
          data: { reviewOutcome: action === 'approve' ? 'approved' : 'rejected', reviewedBy: ctx.user.sub, reviewedAt: new Date() },
        });
        if (action === 'approve' && v.agentLatitude != null && v.agentLongitude != null) {
          await tx.locationCheckpoint.create({
            data: { userId: v.userId, source: 'home_address', latitude: v.agentLatitude, longitude: v.agentLongitude },
          });
        }
        await tx.auditLog.create({
          data: {
            userId: ctx.user.sub,
            action: action === 'approve' ? 'address_review_approved' : 'address_review_rejected',
            resource: 'address_verification',
            resourceId: id,
            details: `Address check for user ${v.userId} ${action === 'approve' ? 'approved' : 'rejected'} after review. ${notes || ''}`.trim(),
          },
        });
      });

      await enqueueNotification({
        userId: v.userId,
        type: action === 'approve' ? 'address_visit_verified' : 'address_visit_not_verified',
        title: 'Address verification update',
        message:
          action === 'approve'
            ? 'Your home address has been verified.'
            : `We could not verify your address. ${notes ? notes + ' ' : ''}Please re-run the Mono address check or upload a utility bill.`,
        channels: ['push', 'email'],
      }).catch(() => null);

      return NextResponse.json({ success: true });
    } catch (error: any) {
      log.error({ error: error.message }, 'Address verification action failed');
      return NextResponse.json({ error: 'Failed to update the verification' }, { status: 500 });
    }
  })
);
