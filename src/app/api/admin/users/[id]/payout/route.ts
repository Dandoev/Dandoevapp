import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { withRoles, getClientIp, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { decryptField } from '@/lib/field-encryption';
import { ensureWallet } from '@/lib/wallet';
import { enqueueNotification } from '@/lib/queue';
import { naira } from '@/lib/customer-notice';
import { MIN_WITHDRAWAL, PayoutError, bankCodeForName, nameMatches, payoutFromWallet, resolveAccount } from '@/lib/payouts';

const ROLES = ['super_admin', 'finance_admin'] as const;
// Wallet money is used for instalments while a plan is open: staff are warned before paying it out.
const HOLDING = ['active', 'approved', 'under_review', 'pending', 'defaulted'] as const;

async function load(userId: string) {
  const [user, wallet, loan] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true, bankName: true, bankAccountNumber: true, bankAccountName: true, monoAccountId: true } }),
    ensureWallet(prisma, userId),
    prisma.loan.findFirst({ where: { userId, status: { in: [...HOLDING] } }, select: { status: true } }),
  ]);
  let accountNumber: string | null = null;
  try { accountNumber = user?.bankAccountNumber ? decryptField(user.bankAccountNumber) : null; } catch { accountNumber = null; }
  return { user, wallet, loan, accountNumber };
}

/** GET /api/admin/users/:id/payout: wallet balance and the bank account a payout would go to. */
export const GET = withRoles([...ROLES], async (_req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const { user, wallet, loan, accountNumber } = await load(id);
  if (!user) return NextResponse.json({ error: 'Customer not found' }, { status: 404 });
  return NextResponse.json({
    success: true,
    data: {
      available: Number(wallet.mainBalance),
      min: MIN_WITHDRAWAL,
      bank: user.bankName && accountNumber
        ? { bankName: user.bankName, accountLast4: accountNumber.slice(-4), accountName: user.bankAccountName, fromMono: !!user.monoAccountId }
        : null,
      planInProgress: loan ? loan.status : null,
    },
  });
});

const bodySchema = z.object({
  amount: z.number().positive(),
  reason: z.string().trim().min(3, 'Say why you are paying this out.').max(200),
});

/**
 * POST /api/admin/users/:id/payout { amount, reason }
 * Send money from the customer's wallet to their saved (connected) bank account, by Paystack transfer.
 * The account must be in the customer's name. If the transfer fails later, the money goes back into the wallet.
 */
export const POST = withRoles([...ROLES], async (req: NextRequest, ctx: ApiContext) => {
  const { id } = await ctx.params;
  const log = logger.child({ route: 'admin/users/payout', userId: id, by: ctx.user.sub });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the amount.' }, { status: 400 });
  const { amount, reason } = parsed.data;

  const { user, wallet, accountNumber } = await load(id);
  if (!user) return NextResponse.json({ error: 'Customer not found' }, { status: 404 });
  if (amount < MIN_WITHDRAWAL) return NextResponse.json({ error: `The smallest payout is ₦${MIN_WITHDRAWAL}.` }, { status: 400 });
  if (amount > Number(wallet.mainBalance)) return NextResponse.json({ error: `That is more than the wallet balance (${naira(Number(wallet.mainBalance))}).` }, { status: 400 });

  try {
    const code = await bankCodeForName(user.bankName);
    if (!accountNumber || !code) return NextResponse.json({ error: "This customer has no bank account saved (or we can't recognise the bank). Ask them to connect or add one in the app." }, { status: 400 });
    const accountName = await resolveAccount(accountNumber, code);
    if (!nameMatches(accountName, user.firstName, user.lastName)) {
      return NextResponse.json({ error: `The saved account is in the name "${accountName}", not the customer's. Payouts only go to the customer's own account.` }, { status: 400 });
    }
    const bank = { code, accountNumber, accountName, name: user.bankName ?? 'Bank' };
    const result = await payoutFromWallet({ userId: id, amount, bank, purpose: 'admin_payout', reason: `DandoEV payment: ${reason}`, actorId: ctx.user.sub });

    await prisma.auditLog.create({
      data: { userId: ctx.user.sub, action: 'admin_wallet_payout', resource: 'user', resourceId: id, ipAddress: getClientIp(req), details: `${naira(amount)} from the wallet to ${result.bank} (${result.status}). Reason: ${reason}` },
    }).catch(() => null);
    await enqueueNotification({
      userId: id, type: 'payment_success', title: 'Money sent to your bank',
      message: `We have sent ${naira(amount)} from your DandoEV wallet to ${result.bank}. It usually arrives within minutes.`,
      channels: ['push', 'email'],
    }).catch(() => null);
    log.info({ amount, status: result.status }, 'Admin payout sent');
    return NextResponse.json({
      success: true,
      data: result,
      message: result.status === 'success' ? `${naira(amount)} sent to ${result.bank}.` : `${naira(amount)} to ${result.bank} is being processed. It usually arrives within minutes.`,
    });
  } catch (error) {
    if (error instanceof PayoutError) return NextResponse.json({ error: error.message }, { status: error.status });
    log.error({ error: (error as Error).message }, 'Admin payout error');
    return NextResponse.json({ error: 'The payout could not be sent just now. Please try again.' }, { status: 500 });
  }
});
