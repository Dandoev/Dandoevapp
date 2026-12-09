import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, withValidation, getClientIp, type ApiContext } from '@/lib/api-handler';
import { checkDeletionEligibility, performAccountDeletion } from '@/lib/account-deletion';
import { cancelOpenApplications } from '@/lib/account-admin';
import { enqueueNotification } from '@/lib/queue';
import { sendEmail } from '@/lib/resend';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const REVIEWER_ROLES = ['super_admin', 'compliance_officer', 'finance_admin'];

const reviewSchema = z
  .object({
    action: z.enum(['approve', 'reject']),
    adminNotes: z.string().max(2000).trim().optional(),
    rejectionReason: z.string().max(1000).trim().optional(),
  })
  .refine((d) => d.action !== 'reject' || !!d.rejectionReason, {
    message: 'A rejection reason is required',
    path: ['rejectionReason'],
  });

type Context = ApiContext & { validatedBody: z.infer<typeof reviewSchema> };

/**
 * PATCH /api/admin/deletion-requests/[id]
 * Approve (deletes the account) or reject a pending deletion request.
 * Approval is refused while the customer owes money or is in default.
 */
export const PATCH = withRoles(
  REVIEWER_ROLES,
  withValidation(reviewSchema, async (req: NextRequest, ctx: Context) => {
    const { id } = await ctx.params;
    const { action, adminNotes, rejectionReason } = ctx.validatedBody;
    const log = logger.child({ requestId: ctx.requestId, route: 'admin/deletion-requests/[id]', deletionRequestId: id, adminId: ctx.user.sub });

    try {
      const request = await prisma.accountDeletionRequest.findUnique({
        where: { id },
        include: { user: { select: { id: true, email: true, firstName: true } } },
      });

      if (!request) {
        return NextResponse.json({ error: 'Deletion request not found' }, { status: 404 });
      }
      if (request.status !== 'pending') {
        return NextResponse.json({ error: `This request is already ${request.status}.` }, { status: 409 });
      }

      // ---- Reject ----
      if (action === 'reject') {
        await prisma.accountDeletionRequest.update({
          where: { id },
          data: {
            status: 'rejected',
            rejectionReason,
            adminNotes,
            reviewedBy: ctx.user.sub,
            reviewedAt: new Date(),
          },
        });

        await prisma.auditLog.create({
          data: {
            userId: ctx.user.sub,
            action: 'account_deletion_rejected',
            resource: 'account_deletion_request',
            resourceId: id,
            details: `Rejected deletion request for user ${request.userId}. Reason: ${rejectionReason}`,
            ipAddress: getClientIp(req),
          },
        });

        await enqueueNotification({
          userId: request.userId,
          type: 'account_deletion_rejected',
          title: 'Account deletion request update',
          message: `We could not delete your DandoEv account yet. Reason: ${rejectionReason}`,
          channels: ['email', 'push'],
        }).catch((err) => log.error({ error: err.message }, 'Failed to queue rejection notice'));

        log.info('Deletion request rejected');
        return NextResponse.json({ success: true, message: 'Request rejected and the customer notified.' });
      }

      // ---- Approve: re-check money owed / default status right now ----
      const eligibility = await checkDeletionEligibility(request.userId);
      if (!eligibility.canDelete) {
        return NextResponse.json(
          {
            error: 'This account cannot be deleted yet.',
            blockers: eligibility.blockers,
            summary: eligibility.summary,
          },
          { status: 409 }
        );
      }

      // Send the confirmation while we still have the customer's email address
      // (skipped on a retry, when the address has already been erased).
      if (!request.user.email.endsWith('@deleted.invalid')) await sendEmail(
        request.user.email,
        'Your DandoEv account has been deleted',
        `<p>Hello ${request.user.firstName || 'there'},</p>
         <p>As you requested, your DandoEv account and personal data have been deleted.
         Records of past loans and payments are kept in de-identified form, as required by Nigerian financial regulations.</p>
         <p>Thank you for riding with DandoEv.</p>`
      ).catch((err) => log.warn({ error: err.message }, 'Deletion confirmation email failed'));

      // Applications still being decided are cancelled (bikes back on sale).
      await cancelOpenApplications(request.userId, 'Cancelled: the customer deleted their account.');
      await performAccountDeletion(request.userId, {
        actorId: ctx.user.sub,
        deletionRequestId: id,
        ipAddress: getClientIp(req),
        userAgent: req.headers.get('user-agent'),
      });

      await prisma.accountDeletionRequest.update({
        where: { id },
        data: {
          status: 'completed',
          adminNotes,
          reviewedBy: ctx.user.sub,
          reviewedAt: new Date(),
          completedAt: new Date(),
        },
      });

      log.info({ userId: request.userId }, 'Deletion request approved and account deleted');
      return NextResponse.json({ success: true, message: 'Account deleted.' });
    } catch (error: any) {
      log.error({ error: error.message }, 'Failed to review deletion request');
      return NextResponse.json(
        { error: error.message?.startsWith('Personal data was erased') ? error.message : 'Failed to process the request. Please try again.' },
        { status: 500 }
      );
    }
  })
);
