import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { getInvoiceSettings, invoiceSettingsSchema, saveInvoiceSettings, INVOICE_FIELDS } from '@/lib/invoice-settings';
import prisma from '@/lib/prisma';

/** GET /api/admin/invoice-settings — company details, which fields show, signature lines. */
export const GET = withRoles(['super_admin', 'finance_admin'], async () => {
  return NextResponse.json({ success: true, data: { settings: await getInvoiceSettings(), fields: INVOICE_FIELDS } });
});

/** PUT /api/admin/invoice-settings — save them (applies to invoices issued from now on). */
export const PUT = withRoles(['super_admin', 'finance_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const parsed = invoiceSettingsSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the invoice settings.' }, { status: 400 });
  const saved = await saveInvoiceSettings(parsed.data);
  await prisma.auditLog.create({
    data: { userId: ctx.user.sub, action: 'invoice_settings_updated', resource: 'system', resourceId: 'invoice_settings', details: 'Invoice layout and company details updated.' },
  }).catch(() => null);
  return NextResponse.json({ success: true, data: { settings: saved } });
});
