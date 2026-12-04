import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, withValidation, type ApiContext } from '@/lib/api-handler';
import { sendReceiptEmail, RECEIPT_EMAILS_ENABLED } from '@/lib/receipts';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const actionSchema = z
  .object({
    action: z.enum(['resend', 'void']),
    reason: z.string().trim().max(500).optional(),
  })
  .refine((d) => d.action !== 'void' || (d.reason && d.reason.length >= 5), {
    message: 'Give a reason for voiding (at least 5 characters)',
    path: ['reason'],
  });

/**
 * PATCH /api/admin/receipts/[id]  { action: 'resend' | 'void', reason? }
 * Receipts are never deleted or edited. A mistake is corrected by voiding (the bike
 * goes back to stock) and issuing a new receipt.
 */
export const PATCH = withRoles(
  ['super_admin', 'operations_admin', 'finance_admin'],
  withValidation(actionSchema, async (req: NextRequest, ctx: ApiContext & { validatedBody: z.infer<typeof actionSchema> }) => {
    const { id } = await ctx.params;
    const { action, reason } = ctx.validatedBody;

    try {
      const receipt = await prisma.receipt.findUnique({ where: { id } });
      if (!receipt) return NextResponse.json({ error: 'Receipt not found' }, { status: 404 });

      if (action === 'resend') {
        if (!RECEIPT_EMAILS_ENABLED) {
          return NextResponse.json({ error: 'Receipt emails are turned off. The customer can view the receipt in their account.' }, { status: 409 });
        }
        const sent = await sendReceiptEmail(id);
        const latest = await prisma.receipt.findUnique({ where: { id }, select: { emailError: true } });
        return sent
          ? NextResponse.json({ success: true, message: 'Receipt emailed to the customer.' })
          : NextResponse.json({ error: `Email failed: ${latest?.emailError || 'unknown error'}` }, { status: 502 });
      }

      // Voiding is a finance decision.
      if (!['super_admin', 'finance_admin'].includes(ctx.user.role)) {
        return NextResponse.json({ error: 'Only finance admins can void receipts.' }, { status: 403 });
      }
      if (receipt.status === 'voided') return NextResponse.json({ error: 'This receipt is already void.' }, { status: 409 });

      await prisma.$transaction(async (tx) => {
        await tx.receipt.update({ where: { id }, data: { status: 'voided', voidedAt: new Date(), voidedBy: ctx.user.sub, voidReason: reason } });
        // Undo the allocation (the ownership transfer receipt didn't allocate anything).
        if (receipt.type !== 'ownership_transfer') {
          await tx.bikeUnit.update({ where: { id: receipt.bikeUnitId }, data: { status: 'in_stock' } });
        }
        await tx.auditLog.create({
          data: {
            userId: ctx.user.sub,
            action: 'receipt_voided',
            resource: 'receipt',
            resourceId: id,
            details: `Receipt ${receipt.number} voided: ${reason}`,
          },
        });
      });
      return NextResponse.json({ success: true, message: 'Receipt voided.' });
    } catch (error: any) {
      logger.error({ error: error.message, requestId: ctx.requestId }, 'Receipt action failed');
      return NextResponse.json({ error: 'Action failed' }, { status: 500 });
    }
  })
);
