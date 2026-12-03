import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { getKycProgress, stageBlockedReason } from '@/lib/kyc-levels';
import { bytidConfig, bytidReference, createAddressLink, BytidError } from '@/lib/bytid';
import { syncAddressLink } from '@/lib/bytid-address';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const text = (max: number) => z.string().trim().min(1).max(max);

const addressSchema = z.object({
  flatNumber: z.string().trim().max(30).optional(),
  buildingNumber: text(30),
  street: text(150),
  landmark: z.string().trim().max(150).optional(),
  city: text(80),
  lga: z.string().trim().max(80).optional(),
  state: text(40),
  consent: z.literal(true, { message: 'Please agree to the address check' }),
});

type Context = ApiContext & { validatedBody: z.infer<typeof addressSchema> };

type Row = {
  id: string; status: string; buildingNumber: string; street: string; city: string; state: string;
  createdAt: Date; completedAt: Date | null; reviewOutcome: string | null; linkUrl: string | null; linkExpiresAt: Date | null;
};

function publicView(v: Row) {
  const linkOpen = v.status === 'requested' && !!v.linkUrl && (!v.linkExpiresAt || v.linkExpiresAt > new Date());
  return {
    id: v.id,
    status: v.status,
    reviewOutcome: v.reviewOutcome,
    address: `${v.buildingNumber} ${v.street}, ${v.city}, ${v.state}`,
    requestedAt: v.createdAt.toISOString(),
    completedAt: v.completedAt?.toISOString() ?? null,
    // The link is only for the customer, and only while it can still be used.
    linkUrl: linkOpen ? v.linkUrl : null,
    linkExpiresAt: linkOpen ? v.linkExpiresAt?.toISOString() ?? null : null,
  };
}

/**
 * GET /api/kyc/address — is the address check available, and the customer's latest request.
 * An open request is refreshed from Bytid, in case its webhook hasn't arrived yet.
 */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const log = logger.child({ requestId: ctx.requestId, route: 'kyc/address', userId: ctx.user.sub });
  const cfg = await bytidConfig();
  let latest = await prisma.addressVerification.findFirst({ where: { userId: ctx.user.sub }, orderBy: { createdAt: 'desc' } });

  if (cfg.enabled && latest?.status === 'requested' && latest.provider === 'bytid' && latest.providerId) {
    try {
      const { changed } = await syncAddressLink(latest.id, log);
      if (changed) latest = await prisma.addressVerification.findUnique({ where: { id: latest.id } });
    } catch (error: any) {
      log.warn({ error: error.message }, 'Could not refresh address link');
    }
  }
  return NextResponse.json({ success: true, data: { enabled: cfg.enabled, latest: latest ? publicView(latest) : null } });
});

/**
 * POST /api/kyc/address — create a Bytid address link. The customer opens it on their phone
 * while at home; it checks the address exists and records where the phone is.
 */
export const POST = withAuth(
  withValidation(addressSchema, async (req: NextRequest, ctx: Context) => {
    const userId = ctx.user.sub;
    const address = ctx.validatedBody;
    const log = logger.child({ requestId: ctx.requestId, route: 'kyc/address', userId });

    const cfg = await bytidConfig();
    if (!cfg.enabled) {
      return NextResponse.json({ error: 'The address check is not available right now. Please upload a utility bill instead.' }, { status: 503 });
    }

    const blocked = stageBlockedReason(await getKycProgress(userId), 'level3');
    if (blocked) return NextResponse.json({ error: blocked, code: 'STAGE_LOCKED' }, { status: 412 });

    const open = await prisma.addressVerification.findFirst({
      where: {
        userId,
        OR: [
          { status: 'requested', linkExpiresAt: { gt: new Date() } },
          { status: 'verified', reviewOutcome: { not: 'rejected' } },
        ],
      },
      select: { status: true },
    });
    if (open) {
      return NextResponse.json(
        { error: open.status === 'requested' ? 'You already have an address link. Open it from home to finish.' : 'Your address is already verified.' },
        { status: 409 }
      );
    }
    // An expired open link no longer counts.
    await prisma.addressVerification.updateMany({
      where: { userId, status: 'requested' },
      data: { status: 'unable_to_verify', linkUrl: null, completedAt: new Date() },
    });

    // Each link is billed by Bytid.
    const rl = await checkRateLimit(`address-check:${userId}`, { maxRequests: 3, windowSeconds: 7 * 86_400 });
    if (!rl.allowed) return rateLimitResponse(rl);

    const user = await prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true } });
    if (!user) return NextResponse.json({ error: 'Account profile not found' }, { status: 404 });

    const record = await prisma.addressVerification.create({
      data: {
        userId,
        provider: 'bytid',
        flatNumber: address.flatNumber || null,
        buildingNumber: address.buildingNumber,
        street: address.street,
        landmark: address.landmark || null,
        city: address.city,
        lga: address.lga || null,
        state: address.state,
      },
    });

    try {
      const appUrl = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
      const line = [address.flatNumber && `Flat ${address.flatNumber}`, `${address.buildingNumber} ${address.street}`, address.city]
        .filter(Boolean)
        .join(', ');
      const link = await createAddressLink({
        address: line,
        state: address.state,
        lga: address.lga,
        customerName: `${user.firstName} ${user.lastName}`.trim(),
        reference: bytidReference('l3', record.id),
        redirectUrl: `${appUrl}/bnpl/kyc?address=done`,
      });
      if (!link.url) throw new BytidError('Bytid did not return an address link', 502);

      const updated = await prisma.$transaction(async (tx) => {
        const v = await tx.addressVerification.update({
          where: { id: record.id },
          data: {
            providerId: link.id,
            taskStatus: link.status ?? null,
            linkUrl: link.url,
            linkExpiresAt: link.expires_at ? new Date(link.expires_at) : new Date(Date.now() + 72 * 3600_000),
          },
        });
        // Keep the profile address in step with the one being verified.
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
            action: 'address_check_requested',
            resource: 'address_verification',
            resourceId: record.id,
            details: `Bytid address link created for ${address.city}, ${address.state}.`,
          },
        });
        return v;
      });

      log.info({ verificationId: record.id, providerId: link.id }, 'Address link created');
      return NextResponse.json(
        { success: true, message: 'Open the link on your phone while you are at home to confirm your address.', data: publicView(updated) },
        { status: 201 }
      );
    } catch (error: any) {
      await prisma.addressVerification.update({
        where: { id: record.id },
        data: { status: 'error', failureReason: String(error.message).slice(0, 500), completedAt: new Date() },
      });
      log.error({ error: error.message, code: error instanceof BytidError ? error.code : undefined }, 'Address link failed');
      if (error instanceof BytidError && error.status === 400) {
        return NextResponse.json({ error: 'Please check the address details and try again.' }, { status: 400 });
      }
      return NextResponse.json({ error: 'We could not start the address check. Please try again, or upload a utility bill instead.' }, { status: 502 });
    }
  })
);
