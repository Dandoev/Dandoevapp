import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, withValidation, getClientIp, type ApiContext } from '@/lib/api-handler';
import { downloadMonoStatementPdf, getMonoStatementPdfJob, requestMonoStatementPdf } from '@/lib/mono';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const ROLES = ['super_admin'];

/** Only accounts this customer linked through Mono. */
async function ownsAccount(userId: string, accountId: string) {
  const [user, check] = await Promise.all([
    prisma.user.findFirst({ where: { id: userId, monoAccountId: accountId }, select: { id: true } }),
    prisma.creditCheck.findFirst({ where: { userId, monoAccountId: accountId }, select: { id: true } }),
  ]);
  return !!(user || check);
}

const clean = (e: unknown) => (e as Error).message.replace(/^Mono API error \[\d+\]:\s*/, '').slice(0, 240);

const startSchema = z.object({ accountId: z.string().min(1).max(64), months: z.number().int().min(1).max(12).default(6) });

/**
 * POST /api/admin/users/:id/mono-statement  { accountId, months? }  (super admin)
 * Asks Mono to build a bank statement PDF (6 months by default) for one of the customer's
 * linked accounts. Mono builds it in the background: poll with GET.
 */
export const POST = withRoles(
  ROLES,
  withValidation(startSchema, async (req: NextRequest, ctx: ApiContext & { validatedBody: z.infer<typeof startSchema> }) => {
    const { id } = await ctx.params;
    const { accountId, months } = ctx.validatedBody;
    if (!(await ownsAccount(id, accountId))) return NextResponse.json({ error: 'This account is not linked to this customer.' }, { status: 404 });
    try {
      const job = await requestMonoStatementPdf(accountId, months);
      await prisma.auditLog.create({
        data: { userId: ctx.user.sub, action: 'mono_statement_requested', resource: 'user', resourceId: id, ipAddress: getClientIp(req), details: `Requested a ${months}-month bank statement (PDF) from Mono.` },
      }).catch((e) => logger.warn({ error: e.message }, 'Audit log failed'));
      return NextResponse.json({ success: true, data: { jobId: job.jobId, status: job.status, ready: !!job.path } });
    } catch (e) {
      logger.warn({ error: (e as Error).message, userId: id }, 'Mono statement PDF request failed');
      return NextResponse.json({ error: `Mono couldn't build the statement: ${clean(e)}` }, { status: 502 });
    }
  })
);

/**
 * GET /api/admin/users/:id/mono-statement?accountId=…&jobId=…[&download=1]  (super admin)
 * Whether the PDF is built yet; with download=1, the PDF itself.
 */
export const GET = withRoles(ROLES, async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const accountId = req.nextUrl.searchParams.get('accountId') || '';
  const jobId = req.nextUrl.searchParams.get('jobId') || '';
  if (!accountId || !jobId) return NextResponse.json({ error: 'accountId and jobId are required.' }, { status: 400 });
  if (!(await ownsAccount(id, accountId))) return NextResponse.json({ error: 'This account is not linked to this customer.' }, { status: 404 });

  try {
    const job = await getMonoStatementPdfJob(accountId, jobId);
    if (req.nextUrl.searchParams.get('download') !== '1') {
      return NextResponse.json({ success: true, data: { jobId, status: job.status, ready: !!job.path } });
    }
    if (!job.path) return NextResponse.json({ error: 'The statement is not ready yet.' }, { status: 409 });
    const pdf = await downloadMonoStatementPdf(job.path);
    return new NextResponse(pdf, {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="bank-statement-${accountId.slice(-6)}.pdf"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (e) {
    return NextResponse.json({ error: `Mono: ${clean(e)}` }, { status: 502 });
  }
});
