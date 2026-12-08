import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, withValidation, getClientIp, type ApiContext } from '@/lib/api-handler';
import { MonoLookupError, lookupDriversLicence } from '@/lib/mono';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const schema = z.object({
  licenseNumber: z.string().trim().min(5).max(30).regex(/^[A-Za-z0-9-]+$/, 'Letters and numbers only'),
  /** YYYY-MM-DD; defaults to the date of birth on the customer's profile. */
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

/**
 * POST /api/admin/users/:id/drivers-licence  { licenseNumber, dateOfBirth? }  (super admin)
 * Checks the customer's driver's licence with Mono (FRSC record), using the name on their
 * profile. Billed by Mono per lookup. The result is shown, not stored; the lookup is audited.
 */
export const POST = withRoles(
  ['super_admin'],
  withValidation(schema, async (req: NextRequest, ctx: ApiContext & { validatedBody: z.infer<typeof schema> }) => {
    const { id } = await ctx.params;
    const user = await prisma.user.findUnique({ where: { id }, select: { firstName: true, lastName: true, dateOfBirth: true } });
    if (!user) return NextResponse.json({ error: 'Customer not found' }, { status: 404 });

    const dateOfBirth = ctx.validatedBody.dateOfBirth ?? user.dateOfBirth?.toISOString().slice(0, 10);
    if (!dateOfBirth) return NextResponse.json({ error: "Enter the customer's date of birth: it's not on their profile." }, { status: 400 });
    const licenseNumber = ctx.validatedBody.licenseNumber.toUpperCase();

    try {
      const record = await lookupDriversLicence({ licenseNumber, dateOfBirth, firstName: user.firstName, lastName: user.lastName });
      await prisma.auditLog.create({
        data: {
          userId: ctx.user.sub, action: 'drivers_licence_lookup', resource: 'user', resourceId: id, ipAddress: getClientIp(req),
          details: `Driver's licence ending ${licenseNumber.slice(-4)} looked up with Mono: ${record ? 'found' : 'not found'}.`,
        },
      }).catch((e) => logger.warn({ error: e.message }, 'Audit log failed'));
      if (!record) return NextResponse.json({ success: true, data: { found: false } });
      return NextResponse.json({ success: true, data: { found: true, record } });
    } catch (e) {
      const status = e instanceof MonoLookupError && e.status < 500 ? 400 : 502;
      return NextResponse.json({ error: `Mono: ${(e as Error).message.slice(0, 240)}` }, { status });
    }
  })
);
