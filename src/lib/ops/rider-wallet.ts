// ============================================================
// The rider's DandoEv wallet in the Rider app: the same wallet, rules and Paystack
// flows as the DandoEv app. Each endpoint runs the main app's own handler
// (src/lib/customer-api/*) for the signed-in rider, so balances, charges,
// withdrawal checks and top-ups can never differ between the two apps.
//
//   GET  /wallet                          balance, bonus, what can be withdrawn
//   GET  /wallet/transactions?from&to     money in and out (same list as the DandoEv app)
//   GET  /wallet/funding-account          their own account number for bank-transfer top-ups
//   GET  /wallet/fee?kind&amount          transaction charge before paying (card | transfer_in | payout)
//   POST /wallet/sync                     credit any Paystack payment a webhook missed
//   POST /wallet/top-up    { amount }     card top-up: Paystack checkout URL
//   GET  /wallet/top-up?reference=        check that payment and credit the wallet
//   GET  /wallet/withdraw                 what can be withdrawn, saved bank
//   POST /wallet/withdraw  { amount, bankCode?, accountNumber? }
//   GET  /banks            (?accountNumber&bankCode → account name)
// ============================================================
import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import prisma from '../prisma';
import type { ApiContext } from '../api-handler';
import { withdrawableBalance } from '../wallet';
import { fundingAccountGet } from '../customer-api/funding-account';
import { walletFeeGet } from '../customer-api/wallet-fee';
import { walletSyncPost } from '../customer-api/wallet-sync';
import { withdrawGet, withdrawPost } from '../customer-api/wallet-withdraw';
import { banksGet } from '../customer-api/banks';
import { transactionsGet } from '../customer-api/transactions';
import { paymentVerifyGet } from '../customer-api/payment-verify';
import { paymentInitialize } from '../customer-api/payment-initialize';

/** Same holds as /api/wallet/withdraw: while a plan is open, wallet money pays it. */
const HOLDING = ['active', 'approved', 'under_review', 'pending', 'defaulted'] as const;
const MAX_TOP_UP = 5_000_000;

async function contextFor(userId: string, req: NextRequest): Promise<ApiContext | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true, role: true } });
  if (!user) return null;
  return { user: { sub: userId, email: user.email, role: String(user.role ?? 'customer') }, requestId: req.headers.get('x-request-id') || crypto.randomUUID() };
}

/** GET /wallet: the balance card. */
async function summary(userId: string) {
  const [bal, plan] = await Promise.all([
    withdrawableBalance(prisma, userId),
    prisma.loan.findFirst({ where: { userId, status: { in: [...HOLDING] } }, select: { status: true } }),
  ]);
  return NextResponse.json({
    success: true,
    data: {
      balance: bal.main,
      bonus: bal.bonus,
      withdrawable: plan ? 0 : bal.withdrawable,
      currency: 'NGN',
      heldForPlan: !!plan,
      note: plan ? 'Your wallet money pays your plan instalments. You can withdraw once the plan is finished.' : null,
    },
  });
}

/** Wallet endpoints for a signed-in rider, or null if the path isn't one. */
export async function riderWallet(req: NextRequest, method: 'GET' | 'POST', path: string[], userId: string): Promise<NextResponse | null> {
  const [a, b] = path;
  if (a !== 'wallet' && a !== 'banks') return null;
  const ctx = await contextFor(userId, req);
  if (!ctx) return NextResponse.json({ error: 'Account not found' }, { status: 404 });

  if (a === 'banks' && method === 'GET' && !b) return banksGet(req, ctx);
  if (a !== 'wallet') return null;

  if (method === 'GET') {
    switch (b) {
      case undefined: return summary(userId);
      case 'transactions': return transactionsGet(req, ctx);
      case 'funding-account': return fundingAccountGet(req, ctx);
      case 'fee': return walletFeeGet(req);
      case 'withdraw': return withdrawGet(req, ctx);
      case 'top-up': return paymentVerifyGet(req, ctx);
    }
  }
  if (method === 'POST') {
    switch (b) {
      case 'sync': return walletSyncPost(req, ctx);
      case 'withdraw': return withdrawPost(req, ctx);
      case 'top-up': {
        const raw = (await req.json().catch(() => null)) as { amount?: unknown } | null;
        const amount = Number(raw?.amount);
        if (!Number.isFinite(amount) || amount < 100 || amount > MAX_TOP_UP) {
          return NextResponse.json({ error: 'Enter an amount from ₦100.' }, { status: 400 });
        }
        return paymentInitialize(req, {
          ...ctx,
          validatedBody: {
            amount: Math.round(amount * 100) / 100,
            metadata: { purpose: 'wallet_topup', source: 'rider_app' },
            // Paystack's done page: tells the rider to go back to the app, which then checks the payment.
            callbackUrl: `${process.env.NEXT_PUBLIC_APP_URL}/app-return?app=rider&to=payment-done`,
          } as Parameters<typeof paymentInitialize>[1]['validatedBody'],
        });
      }
    }
  }
  return null;
}
