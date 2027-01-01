import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { getKycProgress } from '@/lib/kyc-levels';
import { viewableUrl } from '@/lib/storage';
import { approvalBlockers } from '@/lib/loan-approval';
import prisma from '@/lib/prisma';
import { savingsPerRepayment } from '@/lib/loan-engine';

const isPlaceholderEmail = (e: string | null | undefined) => !e || /@phone\.dandoev\./.test(e);

/**
 * GET /api/admin/loans/:id/details
 * Everything staff need to review one application: who applied, the bike and plan,
 * where each KYC step stands, and their documents (short-lived private links).
 * Only the fields needed for review: no password, NIN or BVN values.
 */
export const GET = withRoles(['super_admin', 'finance_admin', 'compliance_officer', 'operations_admin'], async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const loan = await prisma.loan.findUnique({
    where: { id },
    select: {
      id: true, status: true, createdAt: true, tenure: true, loanAmount: true, monthlyRepayment: true, totalRepayable: true,
      numberOfInstallments: true, deliveryFee: true, healthInsuranceFee: true, rejectionReason: true, guarantorsVerified: true, kycVerified: true,
      repaymentIntervalDays: true, repaymentDayOfWeek: true, userId: true, bikeId: true, savingsPerDay: true,
      bikeSerialNumber: true, chassisNumber: true, batteryNumber1: true, batteryNumber2: true, chargerNumber: true, imeiNumber: true,
      bike: { select: { id: true, name: true, brand: true, price: true, images: true } },
      user: {
        select: {
          id: true, firstName: true, lastName: true, middleName: true, email: true, phone: true, isPhoneVerified: true, dateOfBirth: true,
          address: true, city: true, state: true, employmentStatus: true, workAreas: true, createdAt: true, bvnVerified: true, ninVerified: true, bankName: true, bankAccountName: true, monoAccountId: true,
        },
      },
    },
  });
  if (!loan) return NextResponse.json({ error: 'Application not found' }, { status: 404 });

  const [kyc, docs, riders, face, blockers, wallet] = await Promise.all([
    getKycProgress(loan.userId),
    prisma.kycDocument.findMany({ where: { userId: loan.userId }, orderBy: { uploadedAt: 'desc' }, select: { id: true, type: true, fileUrl: true, verificationStatus: true, uploadedAt: true } }),
    prisma.riderVerification.findMany({ where: { userId: loan.userId }, orderBy: { createdAt: 'desc' }, take: 3, include: { platform: { select: { name: true } } } }),
    prisma.smileIdJob.findFirst({
      where: { userId: loan.userId, OR: [{ reason: null }, { reason: { not: 'token_request_failed' } }] },
      orderBy: { createdAt: 'desc' },
      select: { provider: true, status: true, reason: true, createdAt: true, idNumberLast4: true },
    }),
    approvalBlockers(id),
    prisma.wallet.findUnique({ where: { userId: loan.userId }, select: { lockedSaving: true } }),
  ]);
  // Compulsory savings: part of each payment goes to the customer's locked savings vault.
  const savingsEach = savingsPerRepayment(loan);
  const link = (stored: string | null | undefined) => viewableUrl(stored, 3600).catch(() => null); // an hour: staff keep an application open while they review it

  const u = loan.user;
  return NextResponse.json({
    success: true,
    data: {
      loan: {
        id: loan.id, status: loan.status, createdAt: loan.createdAt, tenure: loan.tenure, repaymentIntervalDays: loan.repaymentIntervalDays, repaymentDayOfWeek: loan.repaymentDayOfWeek,
        loanAmount: Number(loan.loanAmount), installment: Number(loan.monthlyRepayment ?? 0), totalRepayable: Number(loan.totalRepayable ?? 0),
        payments: loan.numberOfInstallments, deliveryFee: Number(loan.deliveryFee ?? 0), insurance: Number(loan.healthInsuranceFee ?? 0),
        rejectionReason: loan.rejectionReason, guarantorsVerified: loan.guarantorsVerified, kycVerified: loan.kycVerified,
        bikeId: loan.bikeId,
        savings: { each: savingsEach, overPlan: savingsEach * (loan.numberOfInstallments ?? 0), savedSoFar: Number(wallet?.lockedSaving ?? 0) },
        hardware: { bikeSerialNumber: loan.bikeSerialNumber, chassisNumber: loan.chassisNumber, batteryNumber1: loan.batteryNumber1, batteryNumber2: loan.batteryNumber2, chargerNumber: loan.chargerNumber, imeiNumber: loan.imeiNumber },
      },
      /** What stands in the way of approval (empty = eligible). */
      blockers,
      bike: loan.bike ? { ...loan.bike, price: Number(loan.bike.price), image: loan.bike.images?.[0] ?? null } : null,
      applicant: {
        id: u.id, name: [u.firstName, u.middleName, u.lastName].filter(Boolean).join(' '), email: isPlaceholderEmail(u.email) ? null : u.email, phone: u.phone,
        phoneVerified: u.isPhoneVerified, dateOfBirth: u.dateOfBirth, address: [u.address, u.city, u.state].filter(Boolean).join(', ') || null,
        workType: u.employmentStatus, workAreas: u.workAreas, joined: u.createdAt, bvnVerified: u.bvnVerified, ninVerified: u.ninVerified,
        bank: u.bankName ? `${u.bankName}${u.bankAccountName ? ` · ${u.bankAccountName}` : ''}` : null,
        // Mono fills the bank details in when the customer links; otherwise they were typed in.
        bankFromMono: !!u.monoAccountId,
      },
      kyc: {
        nextStep: kyc.nextStep, completed: kyc.kycCompleted, verified: kyc.kycVerified,
        steps: [
          { label: 'Personal details', state: kyc.details.state },
          { label: 'Work details', state: kyc.rider.state },
          { label: 'Selfie & NIN', state: kyc.level2.state },
          { label: 'BVN', state: kyc.level1.bvn },
          { label: 'Proof of address', state: kyc.level3.state },
          { label: 'Guarantors', state: kyc.guarantors.state },
        ],
      },
      faceCheck: face ? { provider: face.provider, status: face.status, reason: face.reason, at: face.createdAt, ninLast4: face.idNumberLast4 } : null,
      work: await Promise.all(riders.map(async (r) => ({
        platform: r.platform.name, status: r.status, startedWorkingAt: r.startedWorkingAt, riderId: r.riderIdOnPlatform, flags: r.flags,
        activityScreenshot: await link(r.activityScreenshotPath), profileScreenshot: await link(r.profileScreenshotPath), recording: await link(r.recordingPath),
      }))),
      documents: await Promise.all(docs.map(async (d) => ({ id: d.id, type: d.type, status: d.verificationStatus, uploadedAt: d.uploadedAt, url: await link(d.fileUrl) }))),
    },
  });
});
