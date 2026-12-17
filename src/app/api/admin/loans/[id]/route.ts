import { NextRequest, NextResponse } from 'next/server';
import { withRoles, withValidation, type ApiContext } from '@/lib/api-handler';
import { loanActionSchema, type LoanActionInput } from '@/lib/schemas';
import { enqueueNotification } from '@/lib/queue';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { pickupWhen, setPickup } from '@/lib/pickup';
import { generateSchedule } from '@/lib/loan-engine';
import { type TxClient } from '@/lib/prisma-types';
import { broadcastStockUpdates, releaseBikeStock, type StockUpdateEvent } from '@/lib/inventory';
import { approvalBlockers } from '@/lib/loan-approval';
import { invoiceViewUrl, issueInvoice } from '@/lib/invoices';

// ---- Valid state transitions ----
const ALLOWED_TRANSITIONS: Record<string, string[]> = {
  pending: ['under_review', 'rejected'],
  under_review: ['approved', 'rejected'],
  approved: ['active', 'rejected'],
  active: ['completed', 'defaulted'],
};

/**
 * GET /api/admin/loans/[id] — Get single loan details
 */
export const GET = withRoles(
  ['super_admin', 'finance_admin', 'compliance_officer'],
  async (req: NextRequest, ctx: ApiContext) => {
    const id = req.nextUrl.pathname.split('/').pop()!;

    const loan = await prisma.loan.findUnique({
      where: { id },
      include: {
        // Only what staff need: never the password hash or encrypted NIN / BVN fields.
        user: { select: { id: true, firstName: true, lastName: true, email: true, phone: true, dateOfBirth: true, address: true, city: true, state: true, bvnVerified: true, ninVerified: true, createdAt: true } },
        bike: true,
        guarantors: { select: { id: true, fullName: true, phone: true, email: true, relationship: true, kind: true, jobType: true, status: true, ninVerified: true, ninLast4: true, acceptedAt: true, respondedAt: true } },
        repayments: { orderBy: { dueDate: 'asc' } },
        documents: { select: { id: true, type: true, fileName: true, verificationStatus: true, uploadedAt: true } },
      },
    });

    if (!loan) {
      return NextResponse.json({ error: 'Loan not found' }, { status: 404 });
    }

    return NextResponse.json({ success: true, data: loan });
  }
);

/**
 * PATCH /api/admin/loans/[id] — Approve or reject a loan application
 * Enforces state machine transitions.
 */
export const PATCH = withRoles(
  ['super_admin', 'finance_admin'],
  withValidation(
    loanActionSchema,
    async (req: NextRequest, ctx: ApiContext & { validatedBody: LoanActionInput }) => {
      const log = logger.child({ requestId: ctx.requestId, route: 'admin/loans/[id]' });
      const id = req.nextUrl.pathname.split('/').pop()!;
      const { action, adminNotes, rejectionReason, hardware, override, pickup } = ctx.validatedBody;

      try {
        const loan = await prisma.loan.findUnique({
          where: { id },
          include: { user: true },
        });

        if (!loan) {
          return NextResponse.json({ error: 'Loan not found' }, { status: 404 });
        }

        // ---- Enforce state transitions ----
        const targetStatus = action === 'approve' ? 'approved' : 'rejected';
        const allowed = ALLOWED_TRANSITIONS[loan.status];

        if (!allowed || !allowed.includes(targetStatus)) {
          return NextResponse.json(
            {
              error: `Invalid state transition: ${loan.status} → ${targetStatus}`,
              allowedTransitions: allowed || [],
            },
            { status: 409 }
          );
        }

        // ---- Approve: checks, and the bike allocated to the plan ----
        let blockers: string[] = [];
        if (action === 'approve') {
          blockers = await approvalBlockers(id);
          if (blockers.length && !override) {
            return NextResponse.json({ error: `Loan is not eligible for approval: ${blockers.join('; ')}`, blockers }, { status: 409 });
          }
          // The bike is assigned on the pickup day, so approval needs the date (numbers are optional now).
          if (!pickup && !hardware) {
            return NextResponse.json({ error: 'Set the date the rider comes to pick up their bike.' }, { status: 400 });
          }
          if (pickup && Date.parse(pickup.at) < Date.now() - 60 * 60_000) {
            return NextResponse.json({ error: 'The pickup date is in the past.' }, { status: 400 });
          }
        }

        // ---- Update loan and generate schedule (or release stock on reject) in transaction ----
        let stockUpdate: StockUpdateEvent | null = null;
        const updatedLoan = await prisma.$transaction(async (tx: TxClient) => {
          const uLoan = await tx.loan.update({
            where: { id },
            data: {
              status: targetStatus,
              adminNotes,
              rejectionReason: action === 'reject' ? rejectionReason : null,
              approvedBy: action === 'approve' ? ctx.user.sub : null,
              approvedAt: action === 'approve' ? new Date() : null,
              ...(action === 'approve' && hardware ? {
                bikeSerialNumber: hardware.bikeSerialNumber || null,
                chassisNumber: hardware.chassisNumber,
                batteryNumber1: hardware.batteryNumber1,
                batteryNumber2: hardware.batteryNumber2 || null,
                chargerNumber: hardware.chargerNumber,
                imeiNumber: hardware.imeiNumber || null,
              } : {}),
            },
          });

          if (action === 'approve' && hardware) {
            // The unit with this chassis number (if it's in the stock register) is now taken.
            await tx.bikeUnit.updateMany({
              where: { chassisNumber: hardware.chassisNumber.toUpperCase(), status: 'in_stock' },
              data: { status: 'allocated', notes: `Allocated to application ${id.slice(0, 8)}` },
            });
          }

          if (action === 'approve') {
            // Generate the schedule so the customer can see their payments. Its dates are provisional:
            // they're moved to start on the day the bike is received (see plan-start.ts).
            // Uses the terms this loan was applied for on (its own copy), not today's settings.
            const { totalInstallments, totalDays } = await generateSchedule(tx, loan);

            log.info({ loanId: id, totalInstallments, totalDays }, 'Loan schedule and savings plan generated');
          } else if (action === 'reject') {
            stockUpdate = await releaseBikeStock(tx, loan.bikeId, 1);
          }

          return uLoan;
        });

        await broadcastStockUpdates([stockUpdate]);

        // ---- Audit log ----
        await prisma.auditLog.create({
          data: {
            userId: ctx.user.sub,
            action: `loan_${action}`,
            resource: 'loan',
            resourceId: id,
            details: [
              `Loan ${action}ed.`,
              action === 'approve' && hardware ? `Chassis ${hardware.chassisNumber}, battery ${hardware.batteryNumber1}, charger ${hardware.chargerNumber}${hardware.imeiNumber ? `, IMEI ${hardware.imeiNumber}` : ''}.` : '',
              blockers.length ? `Underwriter override despite: ${blockers.join('; ')}.` : '',
              adminNotes || '',
            ].filter(Boolean).join(' '),
          },
        });

        // ---- Pickup appointment ----
        if (action === 'approve' && pickup) await setPickup(id, pickup, ctx.user.sub, false);

        // ---- Notify applicant ----
        const notificationType = action === 'approve' ? 'loan_approved' : 'loan_rejected';
        const notificationTitle = action === 'approve' ? 'Your application is approved' : 'Update on your application';
        const notificationMessage = action === 'approve'
          ? pickup
            ? `Good news: your bike plan is approved. Please come on ${pickupWhen(pickup.at)}${pickup.place ? ` at ${pickup.place}` : ''} to pick up your bike. We'll unbox it with you, record its numbers, and you'll scan a QR code in the app to confirm you've got it. Your first payment is due that day.${pickup.note ? ` ${pickup.note}` : ''}`
            : "Good news: your bike plan is approved. We're getting your bike ready and will let you know when it's ready for handover. Your first payment is due the day you receive your bike."
          : `We couldn't approve your bike plan this time. ${rejectionReason || 'Contact us and we can talk you through why.'}`;

        await enqueueNotification({
          userId: loan.userId,
          type: notificationType,
          title: notificationTitle,
          message: notificationMessage,
          channels: ['email', 'push'],
        });

        // ---- Direct debit: part of the plan agreement, needed before handover ----
        // The rider gets the link to approve it now, so it's done well before pickup.
        if (action === 'approve') {
          const { directDebitRequired, sendDirectDebitRequest } = await import('@/lib/direct-debit');
          if (await directDebitRequired()) {
            await sendDirectDebitRequest(loan.userId, 'approved').catch((error: any) => log.warn({ error: error.message, loanId: id }, 'Could not send the direct-debit link'));
          }
        }

        log.info({ loanId: id, action, by: ctx.user.sub }, `Loan ${action}ed`);

        // ---- Invoice (DEV-INV-…): filled in from the application and the bike allocated ----
        let invoice: { id: string; viewUrl: string } | null = null;
        if (action === 'approve') {
          try {
            const invoiceId = await issueInvoice(id, ctx.user.sub);
            invoice = { id: invoiceId, viewUrl: invoiceViewUrl(invoiceId, 1) };
          } catch (error: any) {
            // The approval stands; staff can issue the invoice again from the application card.
            log.error({ error: error.message, loanId: id }, 'Issuing the invoice failed');
          }
        }

        return NextResponse.json({
          success: true,
          message: `Loan ${action}ed successfully`,
          data: updatedLoan,
          invoice,
        });
      } catch (error) {
        log.error({ error, loanId: id }, 'Loan action error');
        return NextResponse.json({ error: 'Failed to process loan action' }, { status: 500 });
      }
    }
  )
);
