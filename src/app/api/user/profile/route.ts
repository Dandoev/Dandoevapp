import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { NIGERIAN_STATES } from '@/lib/constants';
import prisma from '@/lib/prisma';

// Only the missing parts are sent: the date of birth, the address (all 3 fields), or both.
const schema = z
  .object({
    dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use DD/MM/YYYY').optional(),
    address: z.string().trim().min(8, 'Type your full address: house number, street and area').max(300).optional(),
    city: z.string().trim().min(2, 'Type your town or city').max(100).optional(),
    state: z.string().trim().refine((s) => NIGERIAN_STATES.includes(s), 'Choose your state').optional(),
  })
  .refine((b) => (b.address === undefined) === (b.city === undefined) && (b.city === undefined) === (b.state === undefined), 'Add your address, town and state together')
  .refine((b) => b.dateOfBirth !== undefined || b.address !== undefined, 'Nothing to save');
type Context = ApiContext & { validatedBody: z.infer<typeof schema> };

/** Age from a YYYY-MM-DD birthday, on today's date. */
function age(dob: Date): number {
  const now = new Date();
  let a = now.getUTCFullYear() - dob.getUTCFullYear();
  if (now.getUTCMonth() < dob.getUTCMonth() || (now.getUTCMonth() === dob.getUTCMonth() && now.getUTCDate() < dob.getUTCDate())) a--;
  return a;
}

/**
 * PATCH /api/user/profile   { dateOfBirth (YYYY-MM-DD), address, city, state }
 * The "About you" step right after sign-up. These details are asked once, here,
 * and used everywhere else (application, address check) without asking again.
 */
export const PATCH = withAuth(
  withValidation(schema, async (_req: NextRequest, ctx: Context) => {
    const { dateOfBirth, address, city, state } = ctx.validatedBody;
    let dob: Date | undefined;
    if (dateOfBirth) {
      dob = new Date(`${dateOfBirth}T00:00:00Z`);
      if (Number.isNaN(dob.getTime()) || dob.toISOString().slice(0, 10) !== dateOfBirth) {
        return NextResponse.json({ error: 'Check your date of birth.' }, { status: 400 });
      }
      const years = age(dob);
      if (years < 18) return NextResponse.json({ error: 'You must be 18 or older to use DandoEV.' }, { status: 400 });
      if (years > 100) return NextResponse.json({ error: 'Check your date of birth.' }, { status: 400 });
    }

    await prisma.user.update({
      where: { id: ctx.user.sub },
      data: { ...(dob ? { dateOfBirth: dob } : {}), ...(address !== undefined ? { address, city, state } : {}) },
    });
    return NextResponse.json({ success: true });
  })
);
