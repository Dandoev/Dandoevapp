import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { getInvoiceSettings, saveInvoiceSettings } from '@/lib/invoice-settings';
import { uploadCompanyLogo, UploadRejectedError } from '@/lib/storage';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const ROLES = ['super_admin', 'finance_admin'];

/**
 * POST /api/admin/invoice-settings/logo  (multipart/form-data, field "file")
 * Upload a new company logo for invoices and save it to invoice settings.
 */
export const POST = withRoles(ROLES, async (req: NextRequest, ctx: ApiContext) => {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: 'Choose a logo image to upload.' }, { status: 400 });
  }

  const file = form.get('file');
  if (!file || typeof file === 'string' || file.size === 0) {
    return NextResponse.json({ error: 'Choose a logo image to upload.' }, { status: 400 });
  }

  try {
    const logoUrl = await uploadCompanyLogo(Buffer.from(await file.arrayBuffer()));
    const current = await getInvoiceSettings();
    const settings = await saveInvoiceSettings({
      ...current,
      company: { ...current.company, logoUrl },
    });

    await prisma.auditLog.create({
      data: {
        userId: ctx.user.sub,
        action: 'invoice_logo_updated',
        resource: 'system',
        resourceId: 'invoice_settings',
        details: 'Invoice company logo updated.',
      },
    }).catch(() => null);

    return NextResponse.json({ success: true, data: { logoUrl, settings } }, { status: 201 });
  } catch (error: unknown) {
    if (error instanceof UploadRejectedError) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    const message = error instanceof Error ? error.message : 'Unknown error';
    logger.error({ error: message }, 'Invoice logo upload failed');
    return NextResponse.json({ error: `Could not upload the logo: ${message}` }, { status: 500 });
  }
});
