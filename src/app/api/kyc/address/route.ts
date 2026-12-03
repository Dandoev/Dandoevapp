import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { getKycProgress, stageBlockedReason } from '@/lib/kyc-levels';
import { decryptField } from '@/lib/field-encryption';
import { viewableUrl } from '@/lib/storage';
import {
  youverifyConfig,
  createCandidateFromIdentity,
  createCandidateFromForm,
  requestAddressVerification,
  YouVerifyError,
} from '@/lib/youverify';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const text = (max: number) => z.string().trim().min(1).max(max);

const addressSchema = z.object({
  flatNumber: z.string().trim().max(30).optional(),
  buildingNumber: text(30),
  street: text(150),
  landmark: text(150),
  city: text(80),
  lga: z.string().trim().max(80).optional(),
  state: text(40),
  consent: z.literal(true, { message: 'Please agree to the address visit' }),
});

type Context = ApiContext & { validatedBody: z.infer<typeof addressSchema> };

function publicView(v: { id: string; status: string; buildingNumber: string; street: string; city: string; state: string; createdAt: Date; completedAt: Date | null; reviewOutcome: string | null }) {
  return {
    id: v.id,
    status: v.status,
    reviewOutcome: v.reviewOutcome,
    address: `${v.buildingNumber} ${v.street}, ${v.city}, ${v.state}`,
    requestedAt: v.createdAt.toISOString(),
    completedAt: v.completedAt?.toISOString() ?? null,
  };
}

/**
 * GET /api/kyc/address — is the address visit available, and the customer's latest request.
 */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const [cfg, latest] = await Promise.all([
    youverifyConfig(),
    prisma.addressVerification.findFirst({ where: { userId: ctx.user.sub }, orderBy: { createdAt: 'desc' } }),
  ]);
  return NextResponse.json({ success: true, data: { enabled: cfg.enabled, latest: latest ? publicView(latest) : null } });
});

/**
 * POST /api/kyc/address — request a YouVerify agent visit to confirm the customer's home address.
 */
export const POST = withAuth(
  withValidation(addressSchema, async (req: NextRequest, ctx: Context) => {
    const userId = ctx.user.sub;
    const address = ctx.validatedBody;
    const log = logger.child({ requestId: ctx.requestId, route: 'kyc/address', userId });

    const cfg = await youverifyConfig();
    if (!cfg.enabled) {
      return NextResponse.json({ error: 'Address visits are not available right now. Please upload a utility bill instead.' }, { status: 503 });
    }

    const blocked = stageBlockedReason(await getKycProgress(userId), 'level3');
    if (blocked) return NextResponse.json({ error: blocked, code: 'STAGE_LOCKED' }, { status: 412 });

    const open = await prisma.addressVerification.findFirst({
      where: { userId, OR: [{ status: 'requested' }, { status: 'verified', reviewOutcome: { not: 'rejected' } }] },
      select: { status: true },
    });
    if (open) {
      return NextResponse.json(
        { error: open.status === 'requested' ? 'An address visit is already booked.' : 'Your address is already verified.' },
        { status: 409 }
      );
    }

    // Each visit is billed by YouVerify.
    const rl = await checkRateLimit(`address-visit:${userId}`, { maxRequests: 3, windowSeconds: 7 * 86_400 });
    if (!rl.allowed) return rateLimitResponse(rl);

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        firstName: true, lastName: true, email: true, phone: true, dateOfBirth: true,
        bvn: true, bvnVerified: true, ninNumber: true,
        kycDocuments: { where: { type: 'selfie', verificationStatus: 'verified' }, orderBy: { uploadedAt: 'desc' }, take: 1, select: { fileUrl: true } },
      },
    });
    if (!user) return NextResponse.json({ error: 'Account profile not found' }, { status: 404 });

    const record = await prisma.addressVerification.create({
      data: {
        userId,
        flatNumber: address.flatNumber || null,
        buildingNumber: address.buildingNumber,
        street: address.street,
        landmark: address.landmark,
        city: address.city,
        lga: address.lga || null,
        state: address.state,
      },
    });

    try {
      // Identify the customer to YouVerify by a verified identity number where possible.
      let candidateId: string;
      if (user.bvnVerified && user.bvn) {
        candidateId = (await createCandidateFromIdentity('bvn', decryptField(user.bvn))).id;
      } else if (user.ninNumber) {
        candidateId = (await createCandidateFromIdentity('nin', decryptField(user.ninNumber))).id;
      } else {
        const image = await viewableUrl(user.kycDocuments[0]?.fileUrl, 7 * 86_400);
        if (!image || !user.phone) {
          throw new YouVerifyError('A verified BVN, NIN or selfie and a phone number are needed for an address visit.', 400);
        }
        candidateId = (await createCandidateFromForm({
          firstName: user.firstName,
          lastName: user.lastName,
          mobile: user.phone,
          image,
          email: user.email,
          dateOfBirth: user.dateOfBirth?.toISOString().slice(0, 10),
        })).id;
      }

      const request = await requestAddressVerification(candidateId, address, { dandoevVerificationId: record.id, dandoevUserId: userId });

      const updated = await prisma.$transaction(async (tx) => {
        const v = await tx.addressVerification.update({
          where: { id: record.id },
          data: {
            candidateId,
            providerId: request.id,
            referenceId: request.referenceId ?? null,
            taskStatus: request.taskStatus ?? null,
          },
        });
        // Keep the profile address in step with the verified one.
        await tx.user.update({
          where: { id: userId },
          data: {
            address: [address.flatNumber, address.buildingNumber, address.street].filter(Boolean).join(' '),
            city: address.city,
            state: address.state,
          },
        });
        await tx.auditLog.create({
          data: {
            userId,
            action: 'address_visit_requested',
            resource: 'address_verification',
            resourceId: record.id,
            details: `YouVerify address visit requested for ${address.city}, ${address.state}.`,
          },
        });
        return v;
      });

      log.info({ verificationId: record.id, providerId: request.id }, 'Address visit requested');
      return NextResponse.json(
        { success: true, message: 'Your address visit is booked. An agent will confirm you live there.', data: publicView(updated) },
        { status: 201 }
      );
    } catch (error: any) {
      await prisma.addressVerification.update({
        where: { id: record.id },
        data: { status: 'error', failureReason: String(error.message).slice(0, 500), completedAt: new Date() },
      });
      log.error({ error: error.message }, 'Address visit request failed');
      if (error instanceof YouVerifyError && error.status === 400) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      return NextResponse.json({ error: 'We could not book the address visit. Please try again, or upload a utility bill instead.' }, { status: 502 });
    }
  })
);
