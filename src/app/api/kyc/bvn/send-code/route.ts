import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withAuth, withValidation, type ApiContext } from '@/lib/api-handler';
import { sendBvnLookupOtp } from '@/lib/mono';
import { loadOwnVerification, monoErrorResponse, publicStatus } from '@/lib/bvn-verification';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const sendCodeSchema = z
  .object({
    verificationId: z.string().uuid(),
    method: z.enum(['phone', 'phone_1', 'alternate_phone', 'email']),
    phoneNumber: z.string().regex(/^\+?\d{10,14}$/, 'Enter a valid phone number').optional(),
  })
  .refine((d) => d.method !== 'alternate_phone' || !!d.phoneNumber, {
    message: 'Enter the phone number to send the code to',
    path: ['phoneNumber'],
  });

type Context = ApiContext & { validatedBody: z.infer<typeof sendCodeSchema> };

/**
 * POST /api/kyc/bvn/send-code  { verificationId, method, phoneNumber? }
 * Asks Mono to send the one-time code to the contact the customer chose.
 * Can be called again within the session to resend.
 */
export const POST = withAuth(
  withValidation(sendCodeSchema, async (req: NextRequest, ctx: Context) => {
    const { verificationId, method, phoneNumber } = ctx.validatedBody;
    const log = logger.child({ requestId: ctx.requestId, route: 'kyc/bvn/send-code', userId: ctx.user.sub, verificationId });

    const v = await loadOwnVerification(verificationId, ctx.user.sub);
    if (!v) return NextResponse.json({ error: 'Verification not found' }, { status: 404 });
    if (v.status === 'expired') {
      return NextResponse.json({ error: 'This verification expired. Please enter your BVN again.', status: 'expired' }, { status: 410 });
    }
    if ((v.status !== 'initiated' && v.status !== 'otp_sent') || !v.monoSessionId) {
      return NextResponse.json({ error: `This verification is already ${v.status}.` }, { status: 409 });
    }

    try {
      await sendBvnLookupOtp(v.monoSessionId, method, phoneNumber);
      const updated = await prisma.bvnVerification.update({
        where: { id: v.id },
        data: { status: 'otp_sent', otpMethod: method },
      });
      log.info({ method }, 'BVN code sent');
      return NextResponse.json({ success: true, data: publicStatus(updated) });
    } catch (error: any) {
      log.warn({ error: error.message }, 'Sending BVN code failed');
      return monoErrorResponse(error, 'We could not send the code. Try another option.');
    }
  })
);
