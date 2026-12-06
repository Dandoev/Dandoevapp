import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { uploadPrivateFile, deletePrivateFiles, UploadRejectedError, type FileKind } from '@/lib/storage';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { DOCUMENT_LEVEL, getKycProgress, stageBlockedReason } from '@/lib/kyc-levels';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import type { DocumentType } from '@prisma/client';

const RULES: Partial<Record<DocumentType, { allowed: FileKind[]; maxBytes: number; label: string }>> = {
  national_id: { allowed: ['image', 'pdf'], maxBytes: 8 * 1024 * 1024, label: 'National ID' },
  passport: { allowed: ['image', 'pdf'], maxBytes: 8 * 1024 * 1024, label: 'Passport' },
  drivers_license: { allowed: ['image', 'pdf'], maxBytes: 8 * 1024 * 1024, label: "Driver's licence" },
  selfie: { allowed: ['image'], maxBytes: 8 * 1024 * 1024, label: 'Selfie' },
  utility_bill: { allowed: ['image', 'pdf'], maxBytes: 10 * 1024 * 1024, label: 'Utility bill' },
  bank_statement: { allowed: ['image', 'pdf'], maxBytes: 10 * 1024 * 1024, label: 'Bank statement' },
};

/**
 * POST /api/kyc/documents/upload  (multipart/form-data: type, file)
 * Upload a Level 2 (ID, selfie) or Level 3 (proof of address) document to private storage.
 * Stages must be done in order: rider verification → BVN → ID & selfie → proof of address.
 */
export const POST = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const userId = ctx.user.sub;
  const log = logger.child({ requestId: ctx.requestId, route: 'kyc/documents/upload', userId });

  const rl = await checkRateLimit(`kyc-docs:${userId}`, { maxRequests: 20, windowSeconds: 3600 });
  if (!rl.allowed) return rateLimitResponse(rl);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: 'Please choose a file to upload.' }, { status: 400 });
  }

  const type = String(form.get('type') || '') as DocumentType;
  const rule = RULES[type];
  const level = DOCUMENT_LEVEL[type];
  const upload = form.get('file');
  if (!rule || !level) return NextResponse.json({ error: 'Unknown document type.' }, { status: 400 });
  if (!upload || typeof upload === 'string' || upload.size === 0) {
    return NextResponse.json({ error: 'Please choose a file to upload.' }, { status: 400 });
  }

  const blocked = stageBlockedReason(await getKycProgress(userId), level === 2 ? 'level2' : 'level3');
  if (blocked) return NextResponse.json({ error: blocked, code: 'STAGE_LOCKED' }, { status: 412 });

  try {
    const file = await uploadPrivateFile(Buffer.from(await upload.arrayBuffer()), `kyc/${userId}`, rule);

    // Replace an earlier upload of the same type that hasn't been reviewed yet.
    const superseded = await prisma.kycDocument.findMany({
      where: { userId, type, verificationStatus: 'pending', loanId: null },
      select: { id: true, fileUrl: true },
    });

    const doc = await prisma.$transaction(async (tx) => {
      if (superseded.length) await tx.kycDocument.deleteMany({ where: { id: { in: superseded.map((d) => d.id) } } });
      return tx.kycDocument.create({
        data: { userId, type, fileUrl: file.stored, fileName: `${type}.${file.mimeType.split('/')[1]}`, verificationStatus: 'pending' },
        select: { id: true, type: true, verificationStatus: true, uploadedAt: true },
      });
    });
    await deletePrivateFiles(superseded.map((d) => d.fileUrl));

    log.info({ docId: doc.id, type, level }, 'KYC document uploaded');
    return NextResponse.json({ success: true, data: doc }, { status: 201 });
  } catch (error: any) {
    if (error instanceof UploadRejectedError) return NextResponse.json({ error: error.message }, { status: 400 });
    log.error({ error: error.message }, 'KYC document upload failed');
    return NextResponse.json({ error: 'We could not upload your document. Please try again.' }, { status: 500 });
  }
});
