import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { capturedLocationSchema } from '@/lib/location';
import { checkHandover, confirmHandover, HandoverError } from '@/lib/handover';
import logger from '@/lib/logger';

const schema = z.object({
  action: z.enum(['check', 'confirm']),
  qr: z.string().trim().max(200).optional(),
  code: z.string().trim().max(12).optional(),
  location: capturedLocationSchema.optional(),
});
type Context = ApiContext & { validatedBody: z.infer<typeof schema> };

/**
 * POST /api/loans/handover
 * The rider picks up their bike: `check` shows the bike's numbers for the QR or code staff
 * gave them; `confirm` records that they have it and starts their payments today.
 */
export const POST = withAuth(
  withValidation(schema, async (_req: NextRequest, ctx: Context) => {
    const { action, qr, code, location } = ctx.validatedBody;
    try {
      const data = action === 'check'
        ? await checkHandover(ctx.user.sub, { qr, code })
        : await confirmHandover(ctx.user.sub, { qr, code }, location);
      return NextResponse.json({ success: true, data });
    } catch (e) {
      if (e instanceof HandoverError) return NextResponse.json({ error: e.message }, { status: e.status });
      logger.error({ error: (e as Error).message, userId: ctx.user.sub }, 'Bike handover failed');
      return NextResponse.json({ error: 'Could not confirm the handover. Please try again.' }, { status: 500 });
    }
  })
);
