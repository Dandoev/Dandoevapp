import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { capturedLocationSchema } from '@/lib/location';
import { checkApplicationAddress } from '@/lib/address-check';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const schema = z.object({ location: capturedLocationSchema });

/**
 * POST /api/loans/[id]/location
 * The customer adds the location they didn't share when they applied, while it's still being reviewed.
 */
export const POST = withAuth(
  withValidation(schema, async (_req: NextRequest, ctx: ApiContext & { validatedBody: z.infer<typeof schema> }) => {
    const { id } = await ctx.params;
    const { location } = ctx.validatedBody;
    try {
      const loan = await prisma.loan.findFirst({
        where: { id, userId: ctx.user.sub },
        select: { status: true, locationCheckpoints: { where: { source: 'loan_application' }, take: 1, select: { id: true } } },
      });
      if (!loan) return NextResponse.json({ error: 'Application not found' }, { status: 404 });
      if (loan.locationCheckpoints.length) return NextResponse.json({ success: true, message: 'Your location is already added.' });
      if (!['pending', 'under_review'].includes(loan.status)) return NextResponse.json({ error: 'This application has already been decided.' }, { status: 409 });

      const checkpoint = await prisma.locationCheckpoint.create({
        data: {
          userId: ctx.user.sub, loanId: id, source: 'loan_application',
          latitude: location.latitude, longitude: location.longitude, accuracyMeters: location.accuracy ?? null,
        },
        select: { id: true },
      });
      await checkApplicationAddress(checkpoint.id).catch(() => null);
      return NextResponse.json({ success: true, message: 'Location added.' }, { status: 201 });
    } catch (error) {
      logger.error({ error: (error as Error).message, loanId: id }, 'Could not add the application location');
      return NextResponse.json({ error: 'Could not add your location. Please try again.' }, { status: 500 });
    }
  })
);
