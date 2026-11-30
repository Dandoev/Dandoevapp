import { NextRequest, NextResponse } from "next/server";
import { withRoles, withValidation, type ApiContext } from "@/lib/api-handler";
import { loanActionSchema, type LoanActionInput } from "@/lib/schemas";
import { getApprovalBlockers } from "@/lib/bnpl-workflow";
import prisma from "@/lib/prisma";
import logger from "@/lib/logger";
import { notifyLoanStatusChanged } from "@/lib/notifications";
import { decryptField } from "@/lib/encryption";

const roles = ["super_admin", "credit_underwriter", "finance_admin"];
const loanIdFrom = (req: NextRequest) => req.nextUrl.pathname.split("/").pop()!;

export const GET = withRoles(
  [...roles, "compliance_officer"],
  async (req: NextRequest, ctx: ApiContext) => {
    const loan = await prisma.loan.findUnique({
      where: { id: loanIdFrom(req) },
      include: {
        bike: true,
        user: true,
        guarantors: true,
        documents: true,
        monoAssessment: true,
        transactions: { orderBy: { createdAt: "desc" } },
        repayments: { orderBy: { dueDate: "asc" } },
      },
    });
    if (!loan)
      return NextResponse.json({ error: "Loan not found" }, { status: 404 });
    const [applicantDocuments, faceCheck, identityMatch, watchlistCheck] = await Promise.all([
      prisma.kycDocument.findMany({
        where: { userId: loan.userId, OR: [{ loanId: loan.id }, { loanId: null }] },
        orderBy: { uploadedAt: "desc" },
      }),
      prisma.auditLog.findFirst({ where: { userId: loan.userId, action: { in: ["MONO_PROVE_FACE_VERIFIED", "MONO_PROVE_FACE_REJECTED"] } }, orderBy: { createdAt: "desc" }, select: { action: true, createdAt: true } }),
      prisma.auditLog.findFirst({ where: { userId: loan.userId, action: "MONO_LOOKUP_IDENTITY_VERIFIED" }, orderBy: { createdAt: "desc" }, select: { createdAt: true } }),
      prisma.auditLog.findFirst({ where: { userId: loan.userId, action: { in: ["MONO_WATCHLIST_SUBMITTED", "MONO_WATCHLIST_COMPLETED", "MONO_WATCHLIST_FAILED", "MONO_WATCHLIST_MATCH_FOUND"] } }, orderBy: { createdAt: "desc" }, select: { action: true, createdAt: true } }),
    ]);
    const reveal = req.nextUrl.searchParams.get("reveal") === "1";
    const user = { ...loan.user } as any;
    const sensitive = ["bankAccountNumber", "bvn", "ninNumber"] as const;
    for (const field of sensitive) {
      const value = user[field];
      const plain = value ? decryptField(value) : null;
      user[field] = reveal
        ? plain
        : plain ? `••••${plain.slice(-4)}` : null;
    }
    if (reveal) {
      await prisma.auditLog.create({
        data: {
          userId: ctx.user.sub,
          action: "SENSITIVE_APPLICANT_DATA_VIEWED",
          resource: "loan",
          resourceId: loan.id,
          details: JSON.stringify({ fields: sensitive }),
        },
      });
    }
    return NextResponse.json({
      success: true,
      data: {
        ...loan,
        documents: applicantDocuments,
        user,
        identityReview: {
          faceStatus: faceCheck?.action === "MONO_PROVE_FACE_VERIFIED" ? "verified" : faceCheck?.action === "MONO_PROVE_FACE_REJECTED" ? "rejected" : "pending",
          faceCheckedAt: faceCheck?.createdAt || null,
          identityNumbersConfirmedAt: identityMatch?.createdAt || null,
          watchlistStatus: watchlistCheck?.action || null,
          watchlistCheckedAt: watchlistCheck?.createdAt || null,
        },
        sensitiveData: { revealed: reveal, revealRequiresRole: roles },
      },
    });
  },
);

export const PATCH = withRoles(
  roles,
  withValidation(
    loanActionSchema,
    async (
      req: NextRequest,
      ctx: ApiContext & { validatedBody: LoanActionInput },
    ) => {
      const id = loanIdFrom(req);
      const data = ctx.validatedBody;
      try {
        const loan = await prisma.loan.findUnique({
          where: { id },
          include: {
            guarantors: true,
            monoAssessment: true,
            repayments: true,
            user: true,
            bike: true,
          },
        });
        if (!loan)
          return NextResponse.json(
            { error: "Loan not found" },
            { status: 404 },
          );
        // Mono assessment may be created during the bank-verification step,
        // before the BNPL loan is persisted. In that case loanId is null and
        // the Prisma relation is empty even though the applicant has a valid
        // assessment. Resolve it by the applicant and attach it to this loan.
        if (!loan.monoAssessment) {
          const assessment = await prisma.monoFinancialAssessment.findUnique({ where: { userId: loan.userId } });
          if (assessment) {
            await prisma.monoFinancialAssessment.update({ where: { id: assessment.id }, data: { loanId: loan.id } });
            loan.monoAssessment = assessment;
          }
        }
        // Operations may receive physical serials after credit approval. Make
        // assignment a safe, repeatable action instead of rejecting approved
        // applications with a generic state error.
        if (data.action === "approve" && ["approved", "active"].includes(loan.status)) {
          if (!data.bikeSerialNumber || !data.chassisNumber || !data.batteryNumber1) {
            return NextResponse.json({ error: "Bike serial, chassis number, and primary battery serial are required for assignment" }, { status: 400 });
          }
          const assigned = await prisma.$transaction(async (tx) => {
            const updated = await tx.loan.update({ where: { id }, data: {
              bikeSerialNumber: data.bikeSerialNumber,
              chassisNumber: data.chassisNumber,
              batteryNumber1: data.batteryNumber1,
              batteryNumber2: data.batteryNumber2,
              chargerNumber: data.chargerNumber,
              adminNotes: data.adminNotes || loan.adminNotes,
            }});
            await tx.auditLog.create({ data: {
              userId: ctx.user.sub,
              action: "BNPL_ASSET_ASSIGNED",
              resource: "loan",
              resourceId: id,
              details: JSON.stringify({ bikeSerialNumber: data.bikeSerialNumber, chassisNumber: data.chassisNumber }),
            }});
            return updated;
          });
          return NextResponse.json({ success: true, message: "Physical bike assets assigned", data: assigned });
        }

        if (!["pending", "under_review"].includes(loan.status))
          return NextResponse.json(
            { error: "Loan is not awaiting a decision" },
            { status: 409 },
          );

        if (data.action === "reject") {
          const rejected = await prisma.loan.update({
            where: { id },
            data: {
              status: "rejected",
              rejectionReason:
                data.rejectionReason ||
                "Application did not meet approval requirements",
              adminNotes: data.adminNotes,
              approvedBy: ctx.user.email || ctx.user.sub,
            },
          });
          await notifyLoanStatusChanged(
            loan.user,
            id,
            "rejected",
            data.rejectionReason || "Application did not meet approval requirements"
          ).catch((err) => logger.warn({ err: err.message, loanId: id }, "Rejection notification failed"));

          return NextResponse.json({
            success: true,
            message: "Loan application rejected",
            data: rejected,
          });
        }

        const blockers = getApprovalBlockers(loan);
        if (Number(loan.downPayment) > 0) {
          const paidDownPayment = await prisma.paymentTransaction.findFirst({
            where: {
              loanId: loan.id,
              status: "success",
              amount: loan.downPayment!,
            },
          });
          if (!paidDownPayment)
            blockers.push("BNPL down payment has not been confirmed");
        }
        // A financial assessment marked MANUAL_REVIEW is a deliberate
        // underwriter stop, not an impossible state. Allow the authorised
        // credit underwriter to approve it after reviewing the statement,
        // while keeping every blocker visible and audited. Without the
        // explicit override, all blockers remain hard stops.
        if (blockers.length && !data.overrideBlockers) {
          return NextResponse.json(
            { error: "Loan is not eligible for approval", blockers },
            { status: 409 },
          );
        }

        if (blockers.length && data.overrideBlockers) {
          await prisma.auditLog.create({
            data: {
              userId: ctx.user.sub,
              action: "LOAN_APPROVAL_OVERRIDE",
              resource: "loan",
              resourceId: loan.id,
              details: JSON.stringify({ waivedBlockers: blockers, notes: data.adminNotes }),
            },
          });
        }
        if (loan.repayments.length)
          return NextResponse.json(
            { error: "Repayment schedule already exists" },
            { status: 409 },
          );

        const approved = await prisma.$transaction(async (tx) => {
          const reserved = await tx.bike.updateMany({
            where: { id: loan.bikeId, stockQuantity: { gt: 0 } },
            data: { stockQuantity: { decrement: 1 } },
          });
          if (reserved.count !== 1)
            throw new Error("Bike is no longer in stock");
          const updated = await tx.loan.update({
            where: { id },
            data: {
              status: "approved",
              monoMandateStatus: "awaiting_authorization",
              approvedAt: new Date(),
              approvedBy: ctx.user.email || ctx.user.sub,
              adminNotes: data.adminNotes,
              bikeSerialNumber: data.bikeSerialNumber,
              chassisNumber: data.chassisNumber,
              batteryNumber1: data.batteryNumber1,
              batteryNumber2: data.batteryNumber2,
              chargerNumber: data.chargerNumber,
              guarantorsVerified: true,
            },
          });
          await tx.auditLog.create({
            data: {
              userId: ctx.user.sub,
              action: "BNPL_LOAN_APPROVED",
              resource: "loan",
              resourceId: id,
              details: JSON.stringify({
                installments: 0,
                mandateId: loan.monoMandateId,
                approvedBy: ctx.user.email || ctx.user.sub,
              }),
            },
          });
          return updated;
        });
        const invoiceRef = `DND-INV-${id.slice(0, 8).toUpperCase()}`;
        const receiptRef = `DND-RCP-${id.slice(0, 8).toUpperCase()}`;
        const agreementRef = `DND-AGR-${id.slice(0, 8).toUpperCase()}`;
        await notifyLoanStatusChanged(loan.user, id, "approved", "Your credit application is approved. Authorize Mono Sweep in the app to activate your plan.");
        return NextResponse.json({
          success: true,
          message: "Credit approved. Customer must authorize Mono Sweep before activation and repayment scheduling.",
          documents: { invoiceRef, receiptRef, agreementRef },
          data: approved,
        });
      } catch (error) {
        logger.error({ error, loanId: id }, "Failed to update loan state");
        return NextResponse.json(
          {
            error:
              error instanceof Error ? error.message : "Unable to update loan",
          },
          { status: 500 },
        );
      }
    },
  ),
);
