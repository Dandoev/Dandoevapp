import { NextRequest, NextResponse } from 'next/server';
import type { z } from 'zod';
import { getClientIp, withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { changeName, NameChangeError, nameSchema } from '@/lib/name-change';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';

type Context = ApiContext & { validatedBody: z.infer<typeof nameSchema> };

/**
 * PATCH /api/user/name   { firstName, lastName, middleName? }
 * The rider corrects their own name (e.g. to match their NIN). Refused once their identity
 * is confirmed or a plan is approved: staff correct it then.
 */
export const PATCH = withAuth(
  withValidation(nameSchema, async (req: NextRequest, ctx: Context) => {
    const rl = await checkRateLimit(`name-change:${ctx.user.sub}`, { maxRequests: 5, windowSeconds: 7 * 86_400 });
    if (!rl.allowed) return rateLimitResponse(rl);
    try {
      const data = await changeName({
        userId: ctx.user.sub, ...ctx.validatedBody,
        actor: { id: ctx.user.sub, ip: getClientIp(req), ua: req.headers.get('user-agent') },
      });
      return NextResponse.json({ success: true, data });
    } catch (error) {
      if (error instanceof NameChangeError) return NextResponse.json({ error: error.message }, { status: error.status });
      throw error;
    }
  })
);
