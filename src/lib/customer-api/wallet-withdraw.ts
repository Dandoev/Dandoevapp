// Shared handler: used by /api/wallet/withdraw/route.ts (main app, Supabase session)
// and by the rider API (/api/rider/…, rider session) with the same rules.
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getClientIp, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limiter';
import { decryptField, encryptField } from '@/lib/field-encryption';
import { ensureWallet } from '@/lib/wallet';
import { withdrawableWithPlan } from '@/lib/plan-reserve';
import { feeFor } from '@/lib/fees';
import { MIN_WITHDRAWAL, PayoutError, bankCodeForName, listBanks, nameMatches, payoutFromWallet, resolveAccount } from '@/lib/payouts';

async function load(userId: string) {
  const [user, wallet] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true, bankName: true, bankAccountNumber: true, bankAccountName: true } }),
    ensureWallet(prisma, userId),
  ]);
  let accountNumber: string | null = null;
  try { accountNumber = user?.bankAccountNumber ? decryptField(user.bankAccountNumber) : null; } catch { accountNumber = null; }
  return { user, wallet, accountNumber };
}

/** GET /api/wallet/withdraw — what can be withdrawn and to which saved account. */
export const withdrawGet = (async (_req: NextRequest, ctx: ApiContext) => {
  const { user, accountNumber } = await load(ctx.user.sub);
  // With a plan open, what it needs soon stays in the wallet (lib/plan-reserve.ts).
  const bal = await withdrawableWithPlan(prisma, ctx.user.sub);
  return NextResponse.json({
    success: true,
    data: {
      available: bal.withdrawable,
      /** Bonus money in the wallet: pays instalments, can't be withdrawn. */
      bonus: bal.bonus,
      min: MIN_WITHDRAWAL,
      /** Transaction charge for a withdrawal of the full available amount (the app asks /fee for others). */
      fee: (await feeFor('payout', bal.withdrawable)).charge,
      savedBank: user?.bankName && accountNumber ? { bankName: user.bankName, accountLast4: accountNumber.slice(-4), accountName: user.bankAccountName } : null,
      blocked: bal.blocked,
      /** What stays in the wallet for the plan, and why (null without a plan). */
      kept: bal.reserve.kept,
      note: bal.note,
    },
  });
});

const bodySchema = z.object({
  amount: z.number().positive(),
  /** A different account; leave out to use the saved one. It must be in your own name. */
  bankCode: z.string().regex(/^[\w-]{2,10}$/).optional(),
  accountNumber: z.string().regex(/^\d{10}$/, 'Type the 10-digit account number.').optional(),
});

/**
 * POST /api/wallet/withdraw { amount, bankCode?, accountNumber? }
 * Send money from the main wallet to the customer's own bank account (Paystack transfer).
 * Locked savings are not withdrawn here.
 */
export const withdrawPost = (async (req: NextRequest, ctx: ApiContext) => {
  const log = logger.child({ requestId: ctx.requestId, route: 'wallet/withdraw', userId: ctx.user.sub });
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Check the amount.' }, { status: 400 });
  const { amount, bankCode, accountNumber: newNumber } = parsed.data;

  const rl = await checkRateLimit(`withdraw:${ctx.user.sub}`, { maxRequests: 5, windowSeconds: 3600 });
  if (!rl.allowed) return rateLimitResponse(rl);

  const { user, wallet, accountNumber: savedNumber } = await load(ctx.user.sub);
  if (!user) return NextResponse.json({ error: 'Account not found' }, { status: 404 });
  if (amount < MIN_WITHDRAWAL) return NextResponse.json({ error: `The smallest withdrawal is ₦${MIN_WITHDRAWAL}.` }, { status: 400 });
  const bal = await withdrawableWithPlan(prisma, ctx.user.sub);
  if (bal.blocked) return NextResponse.json({ error: bal.blocked }, { status: 403 });
  // Transaction charge (Paystack's fee × the admin's multiplier), on top when the wallet covers it;
  // otherwise it comes out of what is sent (e.g. "withdraw all of it").
  const quote = await feeFor('payout', amount);
  const feeOnTop = amount + quote.charge <= bal.withdrawable;
  const sendAmount = feeOnTop ? amount : Math.round((amount - quote.charge) * 100) / 100;
  if (sendAmount < MIN_WITHDRAWAL) return NextResponse.json({ error: `After the ₦${quote.charge} transaction charge that would be less than ₦${MIN_WITHDRAWAL}.` }, { status: 400 });
  if (amount > bal.withdrawable) {
    return NextResponse.json({ error: bal.reserve.kept > 0 && amount <= Number(wallet.mainBalance)
      ? `You can withdraw up to ₦${bal.withdrawable.toLocaleString('en-NG')}. ${bal.note ?? ''}`.trim()
      : bal.bonus > 0 && amount <= Number(wallet.mainBalance)
      ? `You can withdraw up to ₦${bal.withdrawable.toLocaleString('en-NG')}. ₦${bal.bonus.toLocaleString('en-NG')} of your wallet is a bonus from DandoEV: it pays your instalments but can't be withdrawn.`
      : 'That is more than your wallet balance.' }, { status: 400 });
  }

  try {
    const usingNew = !!(bankCode && newNumber);
    const accountNumber = usingNew ? newNumber! : savedNumber;
    const code = usingNew ? bankCode! : await bankCodeForName(user.bankName);
    if (!accountNumber || !code) return NextResponse.json({ error: 'Add the bank account to send it to.', needsBank: true }, { status: 400 });

    const accountName = await resolveAccount(accountNumber, code);
    if (!nameMatches(accountName, user.firstName, user.lastName)) {
      return NextResponse.json({ error: `This account is in the name "${accountName}". You can only withdraw to an account in your own name.` }, { status: 400 });
    }
    const bankName = usingNew ? (await listBanks()).find((b) => b.code === code)?.name ?? 'Bank' : user.bankName ?? 'Bank';
    const bank = { code, accountNumber, accountName, name: bankName };

    const result = await payoutFromWallet({ userId: ctx.user.sub, amount: sendAmount, fee: quote.charge, bank, purpose: 'withdrawal', reason: 'DandoEV wallet withdrawal' });
    // Remember a new account for next time.
    if (usingNew) {
      await prisma.user.update({ where: { id: ctx.user.sub }, data: { bankName: bank.name, bankAccountNumber: encryptField(accountNumber), bankAccountName: accountName } });
    }
    await prisma.auditLog.create({
      data: { userId: ctx.user.sub, action: 'wallet_withdrawal', resource: 'wallet', resourceId: wallet.id, ipAddress: getClientIp(req), details: `₦${sendAmount} to ${result.bank} (${result.status}), transaction charge ₦${quote.charge}.` },
    }).catch(() => null);
    log.info({ amount, status: result.status }, 'Withdrawal sent');
    return NextResponse.json({
      success: true,
      data: result,
      message: (result.status === 'success' ? `₦${sendAmount.toLocaleString('en-NG')} is on its way to ${result.bank}.` : `Your withdrawal of ₦${sendAmount.toLocaleString('en-NG')} to ${result.bank} is being processed. It usually arrives within minutes.`)
        + (quote.charge > 0 ? ` Transaction charge: ₦${quote.charge.toLocaleString('en-NG')}.` : ''),
    });
  } catch (error) {
    if (error instanceof PayoutError) return NextResponse.json({ error: error.message }, { status: error.status });
    log.error({ error: (error as Error).message }, 'Withdrawal error');
    return NextResponse.json({ error: 'We could not send your withdrawal just now. Please try again.' }, { status: 500 });
  }
});
