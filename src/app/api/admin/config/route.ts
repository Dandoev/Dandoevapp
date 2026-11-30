import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import { getSystemParameters, systemParametersSchema } from '@/lib/system-parameters';
import logger from '@/lib/logger';

const readers = ['super_admin', 'finance_admin', 'compliance_officer'];

export const GET = withRoles(readers, async () => {
  try {
    return NextResponse.json({ success: true, data: await getSystemParameters() });
  } catch (error) {
    logger.error({ error }, 'System parameters could not be loaded');
    return NextResponse.json({ error: 'System parameters are unavailable' }, { status: 503 });
  }
});

export const POST = withRoles(['super_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const parsed = systemParametersSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid system parameters', details: parsed.error.flatten() }, { status: 400 });
  }
  try {
    const before = await getSystemParameters();
    await prisma.$transaction(async (tx) => {
      for (const [key, value] of Object.entries(parsed.data)) {
        await tx.systemConfig.upsert({ where: { key }, create: { key, value: String(value) }, update: { value: String(value) } });
      }
      await tx.auditLog.create({ data: {
        userId: ctx.user.sub,
        action: 'SYSTEM_PARAMETERS_UPDATED',
        resource: 'system_config',
        details: JSON.stringify({ before, after: parsed.data }),
      } });
    });
    return NextResponse.json({ success: true, data: parsed.data });
  } catch (error) {
    logger.error({ error }, 'System parameters could not be saved');
    return NextResponse.json({ error: 'System parameters were not saved' }, { status: 503 });
  }
});
