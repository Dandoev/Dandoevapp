import { NextRequest, NextResponse } from 'next/server';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { uploadFile } from '@/lib/storage';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { ADDRESS_DOCUMENT_TYPES, ID_DOCUMENT_TYPES } from '@/lib/kyc-levels';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { DocumentType } from '@prisma/client';

const TYPES = Object.values(DocumentType) as string[];
const MAX_BYTES = 8 * 1024 * 1024;

/**
 * POST /api/kyc/upload-base64
 * Body: { base64, type, loanId?, address?, state? }
 * Uploads KYC documents from the mobile app for fallback review when Mono
 * automatic checks are not used.
 */
export const POST = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const userId = ctx.user.sub;
  const log = logger.child({ route: 'kyc/upload-base64', userId });

  try {
    const { base64, type, loanId, address, state } = await req.json();

    if (!base64 || typeof base64 !== 'string' || !TYPES.includes(type)) {
      return NextResponse.json({ error: 'Base64 data and document type are required' }, { status: 400 });
    }
    const docType = type as DocumentType;
    const isId = ID_DOCUMENT_TYPES.includes(docType);
    const isAddress = ADDRESS_DOCUMENT_TYPES.includes(docType);

    if (isId || isAddress) {
      const rl = await checkRateLimit(`kyc-doc:${userId}:${isId ? 'id' : 'address'}`, { maxRequests: 6, windowSeconds: 86_400 });
      if (!rl.allowed) return rateLimitResponse(rl);
    }

    const user = await prisma.user.findUnique({ where: { id: userId }, select: { address: true, state: true } });
    const addr = typeof address === 'string' && address.trim().length >= 5 ? address.trim().slice(0, 300) : user?.address;
    const st = typeof state === 'string' && state.trim() ? state.trim().slice(0, 60) : user?.state;
    if (isAddress && (!addr || !st)) {
      return NextResponse.json({ error: 'Please type your home address and state first.' }, { status: 400 });
    }

    const base64Data = base64.replace(/^data:image\/\w+;base64,/, '');
    const buffer = Buffer.from(base64Data, 'base64');
    if (buffer.length === 0 || buffer.length > MAX_BYTES) {
      return NextResponse.json({ error: 'The photo is too large. Please take it again.' }, { status: 400 });
    }

    const fileName = `${userId}_${type}_${Date.now()}`;
    const uploadResult = await uploadFile(buffer, 'kyc-documents', fileName);

    const kycDoc = await prisma.kycDocument.create({
      data: { userId, loanId, type: docType, fileUrl: uploadResult.url, fileName, verificationStatus: 'pending' },
    });
    if (isAddress && (addr !== user?.address || st !== user?.state)) {
      await prisma.user.update({ where: { id: userId }, data: { address: addr, state: st } });
    }

    log.info({ docId: kycDoc.id, type: kycDoc.type }, 'Mobile KYC document uploaded');
    return NextResponse.json({
      success: true,
      data: { ...kycDoc, rejectionReason: null },
    });
  } catch (error: any) {
    log.error({ error: error.message }, 'Failed to upload mobile KYC document');
    return NextResponse.json({ error: 'Failed to upload document' }, { status: 500 });
  }
});
