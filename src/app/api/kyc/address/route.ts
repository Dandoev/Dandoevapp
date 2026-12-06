import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { MONO_DISCO_CODES, monoEnabled, MonoLookupError, verifyHouseAddress } from '@/lib/mono';
import { geocodeAddress } from '@/lib/address-check';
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
  meterNumber: z.string().trim().min(6, 'Enter a valid electricity meter number').max(30),
  discoCode: z.enum(MONO_DISCO_CODES),
  consent: z.literal(true, { message: 'Please agree to verify your address with Mono' }),
});

type Context = ApiContext & { validatedBody: z.infer<typeof addressSchema> };

type Row = {
  id: string;
  status: string;
  buildingNumber: string;
  street: string;
  city: string;
  state: string;
  providerId: string | null;
  referenceId: string | null;
  isFlagged: boolean;
  agentNotes: string[];
  createdAt: Date;
  completedAt: Date | null;
  reviewOutcome: string | null;
};

function publicView(v: Row) {
  return {
    id: v.id,
    status: v.status,
    reviewOutcome: v.reviewOutcome,
    isFlagged: v.isFlagged,
    discoCode: v.providerId,
    meterLast4: v.referenceId,
    notes: v.agentNotes,
    address: `${v.buildingNumber} ${v.street}, ${v.city}, ${v.state}`,
    requestedAt: v.createdAt.toISOString(),
    completedAt: v.completedAt?.toISOString() ?? null,
  };
}

/**
 * GET /api/kyc/address — whether Mono address verification is available, DisCo list, and latest check.
 */
export const GET = withAuth(async (_req: NextRequest, ctx: ApiContext) => {
  const [enabled, latest] = await Promise.all([
    monoEnabled(),
    prisma.addressVerification.findFirst({ where: { userId: ctx.user.sub }, orderBy: { createdAt: 'desc' } }),
  ]);
  return NextResponse.json({
    success: true,
    data: {
      enabled,
      discoCodes: MONO_DISCO_CODES,
      latest: latest ? publicView(latest) : null,
    },
  });
});

/**
 * POST /api/kyc/address — verify customer's physical house address with Mono House Address Lookup.
 */
export const POST = withAuth(
  withValidation(addressSchema, async (_req: NextRequest, ctx: Context) => {
    const userId = ctx.user.sub;
    const input = ctx.validatedBody;
    const log = logger.child({ requestId: ctx.requestId, route: 'kyc/address', userId });

    if (!(await monoEnabled())) {
      return NextResponse.json(
        { error: 'Mono address verification is not available right now. Please upload a utility bill instead.' },
        { status: 503 }
      );
    }

    const alreadyVerified = await prisma.addressVerification.findFirst({
      where: { userId, status: 'verified', reviewOutcome: { not: 'rejected' } },
      select: { id: true },
    });
    if (alreadyVerified) {
      return NextResponse.json({ error: 'Your home address is already verified.' }, { status: 409 });
    }

    const rl = await checkRateLimit(`address-check:${userId}`, { maxRequests: 5, windowSeconds: 7 * 86_400 });
    if (!rl.allowed) return rateLimitResponse(rl);

    const fullLine = [
      input.flatNumber ? `Flat ${input.flatNumber}` : null,
      `${input.buildingNumber} ${input.street}`,
      input.city,
      input.state,
    ]
      .filter(Boolean)
      .join(', ');

    const record = await prisma.addressVerification.create({
      data: {
        userId,
        provider: 'mono',
        providerId: input.discoCode,
        referenceId: input.meterNumber.slice(-4),
        flatNumber: input.flatNumber || null,
        buildingNumber: input.buildingNumber,
        street: input.street,
        landmark: input.landmark || null,
        city: input.city,
        lga: input.lga || null,
        state: input.state,
      },
    });

    try {
      const res = await verifyHouseAddress({
        meterNumber: input.meterNumber,
        address: fullLine,
        discoCode: input.discoCode,
      });

      const verified = Boolean(res.verified);
      const flagged = verified && res.confidence_level === 0;
      const status = verified ? 'verified' : 'not_verified';
      const notes = [
        res.house_address ? `Matched address: ${res.house_address}` : null,
        res.house_owner ? `Meter owner: ${res.house_owner}` : null,
        res.disco_code ? `DisCo: ${res.disco_code}` : null,
        res.confidence_level !== undefined ? `Confidence: ${res.confidence_level}` : null,
      ].filter((x): x is string => Boolean(x));

      let coords: { lat: number; lng: number } | null = null;
      if (verified) {
        const geo = await geocodeAddress(`${fullLine}, Nigeria`).catch(() => null);
        if (geo) coords = { lat: geo.latitude, lng: geo.longitude };
      }

      const updated = await prisma.$transaction(async (tx) => {
        const v = await tx.addressVerification.update({
          where: { id: record.id },
          data: {
            status,
            taskStatus: verified ? 'verified' : 'not_verified',
            isFlagged: flagged,
            agentNotes: notes,
            ...(coords ? { agentLatitude: coords.lat, agentLongitude: coords.lng } : {}),
            completedAt: new Date(),
          },
        });
        await tx.user.update({
          where: { id: userId },
          data: {
            address: [input.flatNumber, input.buildingNumber, input.street].filter(Boolean).join(' '),
            city: input.city,
            state: input.state,
          },
        });
        if (verified && !flagged && coords) {
          await tx.locationCheckpoint.create({
            data: { userId, source: 'home_address', latitude: coords.lat, longitude: coords.lng },
          });
        }
        await tx.auditLog.create({
          data: {
            userId,
            action: `address_check_${status}`,
            resource: 'address_verification',
            resourceId: record.id,
            details: `Mono address check (${input.discoCode}, meter ending ${input.meterNumber.slice(-4)}): ${status}.`,
          },
        });
        return v;
      });

      if (!verified) {
        return NextResponse.json(
          {
            error: 'Mono could not confirm this meter number and address. Check your details or upload a utility bill.',
            data: publicView(updated),
          },
          { status: 422 }
        );
      }

      log.info({ verificationId: record.id, status, flagged }, 'Mono address verified');
      return NextResponse.json(
        { success: true, message: 'Home address verified with Mono.', data: publicView(updated) },
        { status: 201 }
      );
    } catch (error: any) {
      await prisma.addressVerification.update({
        where: { id: record.id },
        data: { status: 'error', failureReason: String(error.message).slice(0, 500), completedAt: new Date() },
      });
      log.error({ error: error.message }, 'Mono address verification failed');
      const status = error instanceof MonoLookupError && error.status >= 400 && error.status < 500 ? 400 : 502;
      return NextResponse.json(
        { error: error.message || 'We could not verify your address right now. Please try again or upload a utility bill.' },
        { status }
      );
    }
  })
);
