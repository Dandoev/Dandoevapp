import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { customerMessageSchema, listCustomerMessages, saveCustomerMessage } from '@/lib/customer-messages';

/** GET /api/admin/system/messages: the customer messages staff can reword. */
export const GET = withRoles(['super_admin', 'finance_admin', 'operations_admin', 'compliance_officer'], async () => {
  return NextResponse.json({ data: await listCustomerMessages() });
});

/** PUT /api/admin/system/messages: change one message's title and text. */
export const PUT = withRoles(['super_admin', 'finance_admin'], async (req: NextRequest, ctx: ApiContext) => {
  const parsed = customerMessageSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the message' }, { status: 400 });
  const { key, title, text } = parsed.data;
  await saveCustomerMessage(key, { title, text });
  await prisma.auditLog.create({
    data: { userId: ctx.user.sub, action: 'customer_message_updated', resource: 'loan_settings', resourceId: key, details: `Customer message "${key}" set to: ${title} — ${text}`.slice(0, 900) },
  });
  return NextResponse.json({ success: true, data: await listCustomerMessages() });
});
