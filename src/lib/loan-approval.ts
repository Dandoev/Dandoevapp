// What still stands in the way of approving a BNPL application. Staff can approve
// anyway with the underwriter override; the reasons are recorded in the audit log.
import prisma from './prisma';
import { getKycProgress } from './kyc-levels';

export async function approvalBlockers(loanId: string): Promise<string[]> {
  const loan = await prisma.loan.findUnique({
    where: { id: loanId },
    select: { userId: true, guarantors: { select: { status: true, ninVerified: true } } },
  });
  if (!loan) return ['Application not found'];

  const [kyc, assessment] = await Promise.all([
    getKycProgress(loan.userId),
    prisma.creditCheck.findFirst({ where: { loanId, status: 'completed' }, orderBy: { createdAt: 'desc' }, select: { id: true } }),
  ]);

  const blockers: string[] = [];
  if (!kyc.kycCompleted) blockers.push('KYC is not complete');
  if (!assessment) blockers.push('Mono financial assessment is missing');
  const verifiedGuarantors = loan.guarantors.filter((g) => g.status === 'accepted' && g.ninVerified).length;
  if (verifiedGuarantors < 2) blockers.push('Two verified guarantors with signed agreements are required');
  return blockers;
}
