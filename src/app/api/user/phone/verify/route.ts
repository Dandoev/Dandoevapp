import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { checkCode } from '@/lib/phone-verification';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { createFundingAccountInBackground } from '@/lib/funding-account';

const schema = z.object({ code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code') });
type Context = ApiContext & { validatedBody: z.infer<typeof schema> };

/**
 * POST /api/user/phone/verify   { code }
 * Confirms the code from /send-code and saves the number as verified.
 */
export const POST = withAuth(
  withValidation(schema, async (req: NextRequest, ctx: Context) => {
    const userId = ctx.user.sub;
    const result = await checkCode(userId, ctx.validatedBody.code);

    if (!result.ok) {
      const message =
        result.reason === 'expired' ? 'That code has expired. Ask for a new one.'
        : result.reason === 'locked' ? 'Too many wrong codes. Ask for a new one.'
        : `That code is not right. ${result.attemptsLeft} ${result.attemptsLeft === 1 ? 'try' : 'tries'} left.`;
      return NextResponse.json({ error: message, reason: result.reason }, { status: 400 });
    }

    try {
      await prisma.$transaction([
        prisma.user.update({ where: { id: userId }, data: { phone: result.phone, isPhoneVerified: true }, select: { id: true } }),
        prisma.auditLog.create({
          data: { userId, action: 'phone_verified', resource: 'user', resourceId: userId, details: `Phone ending ${result.phone.slice(-4)} verified by SMS.` },
        }),
      ]);
    } catch (error: any) {
      if (error.code === 'P2002') {
        return NextResponse.json({ error: 'This number is already linked to another account.' }, { status: 409 });
      }
      logger.error({ error: error.message, userId }, 'Saving verified phone failed');
      return NextResponse.json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
    }

    // Their own transfer account (Wema) for topping up the wallet: ready when they open it.
    createFundingAccountInBackground(userId);
    return NextResponse.json({ success: true, message: 'Your phone number is verified.' });
  })
);
