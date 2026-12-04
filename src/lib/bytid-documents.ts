// ============================================================
// Automatic document checks with Bytid (no staff review):
//   ID card photo       → POST /documents/verify   (Level 2)
//   Proof of address    → POST /address/documents  (Level 3)
// The result is written onto the KycDocument, with a reason in plain words when it fails,
// so the customer can simply take a clearer photo and try again.
// ============================================================
import type { DocumentType } from '@prisma/client';
import type { Logger } from 'pino';
import { bytidConfig, bytidReference, verifyAddressDocument, verifyIdDocument, type BytidIdDocumentType } from './bytid';
import prisma from './prisma';

const ID_KIND: Partial<Record<DocumentType, BytidIdDocumentType | undefined>> = {
  national_id: undefined, // NIN slip or card: let Bytid tell which
  drivers_license: 'drivers_license',
  passport: 'passport',
};

export type DocumentCheck = { status: 'verified' | 'rejected' | 'pending'; reason: string | null };

const ID_REASONS: Record<string, string> = {
  expired: 'This ID has expired. Please use one that is still valid.',
  document_type_mismatch: 'This is not the type of ID you picked. Choose the right type and try again.',
  quality: 'The photo is not clear. Take it again in good light, with the whole card showing.',
  tampering: 'We could not accept this ID. Please use your original card, not a copy or screenshot.',
  registry: "We couldn't confirm this ID with the government record. Check it is yours and try again.",
};

function idReason(reasons: string[] | undefined): string {
  const r = (reasons ?? []).join(' ').toLowerCase();
  if (r.includes('expir')) return ID_REASONS.expired;
  if (r.includes('type')) return ID_REASONS.document_type_mismatch;
  if (r.includes('tamper') || r.includes('screen') || r.includes('copy')) return ID_REASONS.tampering;
  if (r.includes('registry') || r.includes('not_found')) return ID_REASONS.registry;
  return ID_REASONS.quality;
}

/** Check an ID card photo. Returns 'pending' when Bytid isn't set up (nothing is charged). */
export async function checkIdDocument(doc: { id: string; type: DocumentType }, base64: string, log: Logger): Promise<DocumentCheck> {
  if (!(await bytidConfig()).enabled) return { status: 'pending', reason: null };
  try {
    const res = await verifyIdDocument({ frontImage: base64, documentType: ID_KIND[doc.type], reference: bytidReference('doc', doc.id) });
    const status = res.status === 'verified' ? 'verified' : 'rejected';
    return save(doc.id, res.id, status, status === 'verified' ? null : idReason(res.reasons));
  } catch (error: any) {
    log.error({ error: error.message, docId: doc.id }, 'Bytid ID document check failed');
    return { status: 'pending', reason: null }; // try again later; not the customer's fault
  }
}

/** Check a utility bill / bank statement against the address the customer gave. */
export async function checkAddressDocument(
  doc: { id: string },
  base64: string,
  who: { name: string; address: string; state: string },
  log: Logger
): Promise<DocumentCheck> {
  if (!(await bytidConfig()).enabled) return { status: 'pending', reason: null };
  try {
    const res = await verifyAddressDocument({
      frontImage: base64, address: who.address, state: who.state, name: who.name, reference: bytidReference('addr', doc.id),
    });
    const c = res.checks ?? {};
    // "partial": usually a small spelling difference in the address. Accept it unless the
    // bill is old or in someone else's name.
    const ok = res.status === 'verified' || (res.status === 'partial' && c.recency !== false && c.name_match !== false);
    const reason = ok
      ? null
      : res.status === 'unreadable'
        ? 'The photo is not clear. Take it again in good light, with the whole bill showing.'
        : c.recency === false
          ? 'This bill is too old. Use one from the last 3 months.'
          : c.name_match === false
            ? 'The name on this bill is not yours. Use a bill in your name, or a bank statement.'
            : c.address_match === false
              ? 'The address on this bill is not the address you typed. Check your address and try again.'
              : "We couldn't accept this document. Try a recent electricity bill or bank statement.";
    return save(doc.id, res.id, ok ? 'verified' : 'rejected', reason);
  } catch (error: any) {
    log.error({ error: error.message, docId: doc.id }, 'Bytid address document check failed');
    return { status: 'pending', reason: null };
  }
}

async function save(docId: string, providerId: string, status: 'verified' | 'rejected', reason: string | null): Promise<DocumentCheck> {
  await prisma.kycDocument.update({
    where: { id: docId },
    data: {
      verificationStatus: status,
      verifiedBy: 'bytid',
      verifiedAt: new Date(),
      providerId,
      rejectionReason: reason,
    },
  });
  return { status, reason };
}
