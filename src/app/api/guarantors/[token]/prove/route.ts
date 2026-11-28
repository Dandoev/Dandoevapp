import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { fetchMonoProveCustomer, initiateMonoProve, MonoFeatureUnavailableError } from '@/lib/mono';
import { normalizeNigerianPhone } from '@/lib/phone';

const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');
const getToken = (req: NextRequest) => req.nextUrl.pathname.split('/').at(-3)!;

async function getGuarantor(token: string) {
  return prisma.guarantor.findUnique({
    where: { inviteTokenHash: hashToken(token) },
    include: { loan: { include: { user: true } } },
  });
}

export async function POST(req: NextRequest) {
  const token = getToken(req);
  const guarantor = await getGuarantor(token);
  if (!guarantor || !guarantor.inviteExpiresAt || guarantor.inviteExpiresAt < new Date()) {
    return NextResponse.json({ error: 'This invitation is invalid or expired' }, { status: 404 });
  }
  const phone = normalizeNigerianPhone(guarantor.phone || '');
  if (!phone) return NextResponse.json({ error: 'A valid guarantor phone number is required before verification.' }, { status: 400 });
  const reference = `GVR-${guarantor.id.slice(0, 8)}-${Date.now().toString(36)}`.slice(0, 32);
  try {
    const session = await initiateMonoProve({
      reference,
      redirectUrl: 'https://dandoevapp.onrender.com/guarantor-invite/mono-return',
      customer: {
        name: guarantor.fullName,
        email: guarantor.email || `${guarantor.id}@guarantor.dandoev.app`,
        phone,
      },
    });
    await prisma.auditLog.create({
      data: {
        userId: guarantor.applicantUserId,
        action: 'GUARANTOR_MONO_PROVE_STARTED',
        resource: 'guarantor', resourceId: guarantor.id,
        details: JSON.stringify({ reference: session.reference, sessionId: session.id, provider: 'mono_prove' }),
      },
    });
    return NextResponse.json({ success: true, data: session });
  } catch (error) {
    if (error instanceof MonoFeatureUnavailableError) return NextResponse.json({ error: 'Mono Prove is not enabled for guarantor verification yet.', code: 'MONO_FEATURE_NOT_ENABLED' }, { status: 503 });
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Unable to start guarantor identity verification' }, { status: 502 });
  }
}

export async function GET(req: NextRequest) {
  const token = getToken(req);
  const guarantor = await getGuarantor(token);
  if (!guarantor || !guarantor.inviteExpiresAt || guarantor.inviteExpiresAt < new Date()) return NextResponse.json({ error: 'This invitation is invalid or expired' }, { status: 404 });
  const started = await prisma.auditLog.findFirst({ where: { userId: guarantor.applicantUserId, action: 'GUARANTOR_MONO_PROVE_STARTED', resource: 'guarantor', resourceId: guarantor.id }, orderBy: { createdAt: 'desc' } });
  if (!started) return NextResponse.json({ success: true, verified: false, status: 'not_started' });
  let details: any = {};
  try { details = JSON.parse(started.details || '{}'); } catch { /* ignore malformed legacy audit data */ }
  const result = await fetchMonoProveCustomer(details.reference);
  if (result?.verified && !guarantor.verifiedAt) {
    await prisma.guarantor.update({ where: { id: guarantor.id }, data: { verifiedAt: new Date() } });
  }
  return NextResponse.json({ success: true, verified: Boolean(result?.verified), status: result?.status || 'pending', data: result?.customer || null });
}
