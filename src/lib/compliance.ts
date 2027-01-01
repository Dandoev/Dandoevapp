// ============================================================
// Admin → Compliance, beyond the per-check review queues:
//  - guarantorProofsWaiting(): guarantors' proofs of address nobody has checked yet
//  - complianceHistory(): every check that has finished (passed, failed, cancelled, decided),
//    newest first, so staff can see what happened and not only what is waiting.
// ============================================================
import prisma from './prisma';
import { evidenceUrl } from './evidence-file';

const userSelect = { id: true, firstName: true, lastName: true, email: true, phone: true } as const;
const NOT_DELETED = { NOT: { email: { endsWith: '@deleted.invalid' } } };

/** A guarantor is copied onto each new application with the same documents: keep one per document. */
function onePerDocument<T extends { addressProofUrl: string | null }>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => { const k = r.addressProofUrl ?? ''; if (seen.has(k)) return false; seen.add(k); return true; });
}

/** Accepted guarantors whose proof of address is still waiting for a person. */
export async function guarantorProofsWaiting() {
  const rows = await prisma.guarantor.findMany({
    where: { status: 'accepted', addressProofUrl: { not: null }, OR: [{ addressProofStatus: null }, { addressProofStatus: 'pending' }], applicant: NOT_DELETED },
    orderBy: { respondedAt: 'desc' },
    select: {
      id: true, loanId: true, fullName: true, address: true, phone: true, relationship: true, respondedAt: true, addressProofUrl: true,
      applicant: { select: userSelect },
    },
  });
  // Decisions go through an application: use a copy that is on one (the newest such).
  const onApplication = rows.filter((r) => r.loanId);
  const pick = (g: (typeof rows)[number]) => onApplication.find((r) => r.addressProofUrl === g.addressProofUrl) ?? g;
  return onePerDocument(rows).reverse().map(pick).map((g) => ({
    id: g.id, loanId: g.loanId, fullName: g.fullName, address: g.address, phone: g.phone, relationship: g.relationship,
    respondedAt: g.respondedAt, userId: g.applicant.id, user: g.applicant,
    addressProof: evidenceUrl(g.addressProofUrl, `/api/admin/compliance/guarantor-proofs/${g.id}/file`),
  }));
}

export type HistoryItem = {
  id: string;
  kind: 'bvn' | 'face' | 'address' | 'doc' | 'guarantor' | 'rider';
  userId: string;
  user: { id: string; firstName: string | null; lastName: string | null; email: string | null; phone: string | null };
  at: string;
  /** passed | failed | cancelled | waiting */
  result: 'passed' | 'failed' | 'cancelled' | 'waiting';
  label: string;
  detail: string | null;
  byStaff: boolean;
};

const plain = (s: string | null | undefined) => (s ? s.replace(/_/g, ' ') : null);

/** Finished checks from the last `days` days, newest first. */
export async function complianceHistory(days = 30): Promise<HistoryItem[]> {
  const since = new Date(Date.now() - days * 86_400_000);
  const [bvn, face, address, docs, guarantors, riders] = await Promise.all([
    prisma.bvnVerification.findMany({ where: { createdAt: { gte: since }, user: NOT_DELETED }, select: { id: true, status: true, bvnLast4: true, failureReason: true, reviewedBy: true, createdAt: true, completedAt: true, reviewedAt: true, user: { select: userSelect } } }),
    prisma.smileIdJob.findMany({ where: { createdAt: { gte: since }, user: NOT_DELETED }, select: { id: true, status: true, reason: true, reviewOutcome: true, reviewedAt: true, createdAt: true, completedAt: true, user: { select: userSelect } } }),
    prisma.addressVerification.findMany({ where: { createdAt: { gte: since }, user: NOT_DELETED }, select: { id: true, status: true, failureReason: true, reviewOutcome: true, reviewedAt: true, createdAt: true, completedAt: true, user: { select: userSelect } } }),
    prisma.kycDocument.findMany({ where: { uploadedAt: { gte: since }, user: NOT_DELETED }, select: { id: true, type: true, verificationStatus: true, verifiedBy: true, rejectionReason: true, uploadedAt: true, verifiedAt: true, user: { select: userSelect } } }),
    prisma.guarantor.findMany({ where: { status: 'accepted', respondedAt: { gte: since }, addressProofUrl: { not: null }, applicant: NOT_DELETED }, orderBy: { respondedAt: 'desc' }, select: { id: true, fullName: true, addressProofStatus: true, addressProofUrl: true, respondedAt: true, applicant: { select: userSelect } } }).then(onePerDocument),
    prisma.riderVerification.findMany({ where: { createdAt: { gte: since }, user: NOT_DELETED }, select: { id: true, status: true, rejectionReason: true, reviewedBy: true, reviewedAt: true, createdAt: true, platform: { select: { name: true } }, user: { select: userSelect } } }),
  ]);

  const out: HistoryItem[] = [];
  const iso = (...d: (Date | null | undefined)[]) => (d.find(Boolean) as Date).toISOString();

  for (const v of bvn) {
    const s = v.status as string;
    const result = s === 'verified' ? 'passed' : s === 'failed' ? 'failed' : s === 'review' ? 'waiting' : 'cancelled';
    out.push({ id: v.id, kind: 'bvn', userId: v.user.id, user: v.user, at: iso(v.reviewedAt, v.completedAt, v.createdAt), result,
      label: `BVN ••${v.bvnLast4}`, detail: result === 'cancelled' ? `Not finished (${plain(s)})` : plain(v.failureReason), byStaff: !!v.reviewedBy });
  }
  for (const j of face) {
    const s = j.status as string;
    const result = j.reviewOutcome === 'approved' || s === 'clear' ? 'passed'
      : j.reviewOutcome === 'rejected' || s === 'block' ? 'failed'
      : s === 'attention' ? 'waiting'
      : 'cancelled';
    out.push({ id: j.id, kind: 'face', userId: j.user.id, user: j.user, at: iso(j.reviewedAt, j.completedAt, j.createdAt), result,
      label: 'Face check (selfie vs NIN)',
      detail: s === 'error' ? `Customer didn't finish: ${plain(j.reason) ?? 'stopped'}` : plain(j.reason), byStaff: !!j.reviewOutcome });
  }
  for (const a of address) {
    const s = a.status as string;
    const result = a.reviewOutcome === 'approved' ? 'passed' : a.reviewOutcome === 'rejected' ? 'failed'
      : s === 'verified' ? 'passed' : s === 'not_verified' ? 'failed' : s === 'requested' ? 'waiting' : 'cancelled';
    out.push({ id: a.id, kind: 'address', userId: a.user.id, user: a.user, at: iso(a.reviewedAt, a.completedAt, a.createdAt), result,
      label: 'Home address check', detail: plain(a.failureReason) ?? (result === 'cancelled' ? plain(s) : null), byStaff: !!a.reviewOutcome });
  }
  for (const d of docs) {
    const result = d.verificationStatus === 'verified' ? 'passed' : d.verificationStatus === 'rejected' ? 'failed' : 'waiting';
    out.push({ id: d.id, kind: 'doc', userId: d.user.id, user: d.user, at: iso(d.verifiedAt, d.uploadedAt), result,
      label: plain(d.type)!.replace(/^./, (c) => c.toUpperCase()), detail: d.rejectionReason, byStaff: !!d.verifiedBy && d.verifiedBy !== 'bytid' });
  }
  for (const g of guarantors) {
    const s = g.addressProofStatus;
    const result = s === 'approved' || s === 'verified' ? 'passed' : s === 'rejected' || s === 'failed' ? 'failed' : 'waiting';
    out.push({ id: g.id, kind: 'guarantor', userId: g.applicant.id, user: g.applicant, at: iso(g.respondedAt), result,
      label: `Guarantor proof of address: ${g.fullName}`, detail: null, byStaff: s === 'approved' || s === 'rejected' });
  }
  for (const r of riders) {
    const s = r.status as string;
    const result = s === 'verified' ? 'passed' : s === 'rejected' ? 'failed' : s === 'pending' || s === 'needs_info' ? 'waiting' : 'cancelled';
    out.push({ id: r.id, kind: 'rider', userId: r.user.id, user: r.user, at: iso(r.reviewedAt, r.createdAt), result,
      label: `Rider work (${r.platform.name})`, detail: s === 'needs_info' ? `Asked the rider for more: ${r.rejectionReason ?? ''}`.trim() : r.rejectionReason, byStaff: !!r.reviewedBy });
  }
  // A customer who finished a check (passed or failed) doesn't need their earlier unfinished
  // tries of the same check listed: keep only the finished ones. Unfinished tries stay when
  // there is nothing finished yet (e.g. someone who keeps closing the face scan).
  const finished = new Set(out.filter((i) => i.result === 'passed' || i.result === 'failed').map((i) => `${i.userId}:${i.kind}`));
  const kept = out.filter((i) => i.result !== 'cancelled' || !finished.has(`${i.userId}:${i.kind}`));
  return kept.sort((a, b) => b.at.localeCompare(a.at));
}
