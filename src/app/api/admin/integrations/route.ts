import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, withValidation, getClientIp, type ApiContext } from '@/lib/api-handler';
import { listSettingsForAdmin, saveSetting, removeSetting, isManagedKey, keyDef } from '@/lib/integration-settings';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

// Only super admins can see or change provider keys.
const ROLES = ['super_admin'];

/** GET /api/admin/integrations — every provider key, where it comes from, and a masked preview. */
export const GET = withRoles(ROLES, async (req: NextRequest, ctx: ApiContext) => {
  try {
    return NextResponse.json({
      success: true,
      data: {
        integrations: await listSettingsForAdmin(),
        encryptionReady: !!process.env.FIELD_ENCRYPTION_KEY,
      },
    });
  } catch (error: any) {
    logger.error({ error: error.message, requestId: ctx.requestId }, 'Failed to list integration settings');
    return NextResponse.json({ error: 'Failed to load integrations' }, { status: 500 });
  }
});

const saveSchema = z.object({
  key: z.string().max(80),
  value: z.string().trim().min(1, 'Enter a value').max(1000),
});

/** PUT /api/admin/integrations  { key, value } — add or replace a key (stored encrypted). */
export const PUT = withRoles(
  ROLES,
  withValidation(saveSchema, async (req: NextRequest, ctx: ApiContext & { validatedBody: z.infer<typeof saveSchema> }) => {
    const { key, value } = ctx.validatedBody;
    const def = keyDef(key);
    if (!def || !isManagedKey(key)) return NextResponse.json({ error: 'This setting cannot be managed here.' }, { status: 400 });
    if (!process.env.FIELD_ENCRYPTION_KEY) {
      return NextResponse.json({ error: 'Set FIELD_ENCRYPTION_KEY on the server before saving keys here.' }, { status: 503 });
    }
    if (def.options && !def.options.includes(value)) {
      return NextResponse.json({ error: `Choose one of: ${def.options.join(', ')}` }, { status: 400 });
    }
    if (def.pattern && !def.pattern.test(value)) {
      return NextResponse.json({ error: `That doesn't look like a valid ${def.label}.` }, { status: 400 });
    }

    try {
      await saveSetting(key, value, ctx.user.sub);
      await prisma.auditLog.create({
        data: {
          userId: ctx.user.sub,
          action: 'integration_key_updated',
          resource: 'integration_setting',
          resourceId: key,
          details: `Updated ${key}.`, // never log the value
          ipAddress: getClientIp(req),
          userAgent: req.headers.get('user-agent'),
        },
      });
      logger.info({ key, adminId: ctx.user.sub }, 'Integration key updated');
      return NextResponse.json({ success: true });
    } catch (error: any) {
      logger.error({ error: error.message, key }, 'Failed to save integration key');
      return NextResponse.json({ error: 'Failed to save the key' }, { status: 500 });
    }
  })
);

/** DELETE /api/admin/integrations?key=… — remove the dashboard value (falls back to the server setting). */
export const DELETE = withRoles(ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const key = new URL(req.url).searchParams.get('key') || '';
  if (!isManagedKey(key)) return NextResponse.json({ error: 'This setting cannot be managed here.' }, { status: 400 });

  try {
    await removeSetting(key);
    await prisma.auditLog.create({
      data: {
        userId: ctx.user.sub,
        action: 'integration_key_removed',
        resource: 'integration_setting',
        resourceId: key,
        details: `Removed dashboard value for ${key}; the server setting is used if present.`,
        ipAddress: getClientIp(req),
      },
    });
    return NextResponse.json({ success: true });
  } catch (error: any) {
    logger.error({ error: error.message, key }, 'Failed to remove integration key');
    return NextResponse.json({ error: 'Failed to remove the key' }, { status: 500 });
  }
});
