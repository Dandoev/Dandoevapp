import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import { messagingChecks, recentFailures } from '@/lib/messaging-health';
import { isPlaceholderEmail } from '@/lib/signup-verification';
import { sendEmail } from '@/lib/resend';
import { sendSms } from '@/lib/termii';
import { getSetting } from '@/lib/integration-settings';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const ROLES = ['super_admin'];

/**
 * GET /api/admin/integrations/messaging-check (super admin): can DandoEV send codes? Checks
 * the SMS and email settings (never shows a key) and lists the latest failed sends.
 */
export const GET = withRoles(ROLES, async () => {
  const [checks, failures] = await Promise.all([messagingChecks(), recentFailures()]);
  return NextResponse.json({ success: true, data: { checks, failures: failures.slice(0, 15), checkedAt: new Date().toISOString() } });
});

/**
 * POST /api/admin/integrations/messaging-check  { channel: 'sms' | 'email' } (super admin):
 * sends a test message to the admin's own phone or email, the same way customer codes are
 * sent, and answers with the provider's own error if it fails.
 */
export const POST = withRoles(ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const body = (await req.json().catch(() => ({}))) as { channel?: string };
  const channel = body.channel === 'email' ? 'email' : body.channel === 'sms' ? 'sms' : null;
  if (!channel) return NextResponse.json({ error: 'Choose sms or email.' }, { status: 400 });

  const keyName = channel === 'email' ? 'RESEND_API_KEY' : 'TERMII_API_KEY';
  if (!(await getSetting(keyName))) return NextResponse.json({ error: `${keyName} is not set, so nothing can be sent.` }, { status: 400 });

  const me = await prisma.user.findUnique({ where: { id: ctx.user.sub }, select: { email: true, phone: true, firstName: true } });
  const to = channel === 'email' ? (me?.email && !isPlaceholderEmail(me.email) ? me.email : null) : me?.phone ?? null;
  if (!to) {
    return NextResponse.json({ error: channel === 'email' ? "Your account has no email address to send to." : "Your account has no phone number to send to. Add one to your profile first." }, { status: 400 });
  }
  const masked = channel === 'email' ? to.replace(/^(.{2}).*@/, '$1***@') : `****${to.slice(-4)}`;
  const time = new Date().toLocaleTimeString('en-NG', { timeZone: 'Africa/Lagos', hour: '2-digit', minute: '2-digit' });

  try {
    if (channel === 'sms') {
      await sendSms(to, `DandoEV test: text messages are working (${time}). Customers' phone codes are sent the same way.`, 'otp');
    } else {
      await sendEmail(to, 'DandoEV test: emails are working', `<p>Hi ${me?.firstName ?? 'there'},</p><p>This is a test from Admin → Integrations, sent at ${time}. Customers' email codes are sent the same way, so they're working too.</p>`);
    }
    logger.info({ channel, adminId: ctx.user.sub }, 'Messaging test sent');
    return NextResponse.json({ success: true, data: { sentTo: masked } });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message || 'The provider refused the message.', sentTo: masked }, { status: 502 });
  }
});
