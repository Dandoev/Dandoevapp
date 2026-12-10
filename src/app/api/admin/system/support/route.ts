import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { getSupportContact, saveSupportContact, supportContactSchema } from '@/lib/support-contact';

/** GET /api/admin/system/support: the support contacts customers see in the app. */
export const GET = withRoles(['super_admin', 'finance_admin', 'operations_admin'], async () => {
  return NextResponse.json({ data: await getSupportContact() });
});

/** PUT /api/admin/system/support: change them. */
export const PUT = withRoles(['super_admin', 'finance_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const parsed = supportContactSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the contact details' }, { status: 400 });
  await saveSupportContact(parsed.data);
  await prisma.auditLog.create({
    data: {
      userId: ctx.user.sub,
      action: 'support_contact_updated',
      resource: 'loan_settings',
      resourceId: 'support_contact',
      details: `Support contact set: phone ${parsed.data.phone || '—'}, WhatsApp ${parsed.data.whatsapp || '—'}, email ${parsed.data.email || '—'}.`,
    },
  });
  return NextResponse.json({ success: true, data: parsed.data });
});
