import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

type Params = { params: Promise<{ token: string }> };

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/**
 * POST /api/guarantor-invite/:token/report  { bytes, files, online, httpStatus? }
 * The guarantor's form did not reach the app (connection dropped, or refused by the web
 * server as too large). Saved on the guarantor as their last refused try, for staff.
 */
export async function POST(req: NextRequest, { params }: Params) {
  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const limited = await checkRateLimit(`ginvite-report:${ip}`, { maxRequests: 20, windowSeconds: 3600 });
  if (!limited.allowed) return rateLimitResponse(limited);

  const token = (await params).token;
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(token)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const b = await req.json().catch(() => ({})) as { bytes?: unknown; files?: unknown; online?: unknown; httpStatus?: unknown };
  const bytes = Math.max(0, Math.min(Number(b.bytes) || 0, 1e9));
  const files = Math.max(0, Math.min(Number(b.files) || 0, 10));
  const httpStatus = Number(b.httpStatus) || null;

  const size = bytes ? ` (${mb(bytes)} in ${files} file${files === 1 ? '' : 's'})` : '';
  const reason = httpStatus === 413
    ? `Upload too large for the server${size}.`
    : httpStatus
      ? `Upload refused by the server before it reached the app, error ${httpStatus}${size}.`
      : `Upload did not get through: the connection dropped${size}${b.online === false ? ', phone was offline' : ''}.`;

  const done = await prisma.guarantor.updateMany({
    where: { inviteToken: token, status: 'invited' },
    data: { inviteFailedAt: new Date(), inviteFailureReason: reason },
  });
  if (done.count) logger.warn({ route: 'guarantor-invite/report', bytes, files, httpStatus }, reason);
  return NextResponse.json({ success: true });
}
