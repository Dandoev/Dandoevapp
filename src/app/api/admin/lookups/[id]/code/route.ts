import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, withValidation, type ApiContext } from '@/lib/api-handler';
import { LookupStepError, confirmBvnCode, sendBvnCode } from '@/lib/mono-lookups';
import { MonoLookupError } from '@/lib/mono';
import logger from '@/lib/logger';

const schema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('send'), method: z.enum(['phone', 'phone_1', 'alternate_phone', 'email']),
    phone: z.string().trim().regex(/^(\+?234|0)\d{10}$/, 'Enter a Nigerian phone number').optional(),
  }).refine((b) => b.method !== 'alternate_phone' || b.phone, 'Enter the phone number'),
  z.object({ action: z.literal('confirm'), code: z.string().trim().regex(/^\d{4,8}$/, 'Enter the code') }),
]);

/** POST /api/admin/lookups/:id/code : BVN only. Send the code to the BVN's owner, then confirm it. */
export const POST = withRoles(
  ['super_admin'],
  withValidation(schema, async (_req: NextRequest, ctx: ApiContext & { validatedBody: z.infer<typeof schema> }) => {
    const { id } = await ctx.params;
    const body = ctx.validatedBody;
    try {
      if (body.action === 'confirm') return NextResponse.json({ success: true, data: await confirmBvnCode(id, body.code) });
      await sendBvnCode(id, body.method, body.phone);
      return NextResponse.json({ success: true });
    } catch (e) {
      if (e instanceof LookupStepError) return NextResponse.json({ error: e.message }, { status: e.status });
      if (e instanceof MonoLookupError && e.status < 500) return NextResponse.json({ error: `Mono: ${e.message.slice(0, 240)}` }, { status: 400 });
      logger.error({ error: (e as Error).message, requestId: ctx.requestId }, 'BVN lookup step failed');
      return NextResponse.json({ error: 'Mono did not answer. Try again.' }, { status: 502 });
    }
  })
);
