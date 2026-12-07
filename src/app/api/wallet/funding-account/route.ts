import { NextRequest, NextResponse } from 'next/server';
import { getSetting } from '@/lib/integration-settings';
import { withAuth, type ApiContext } from '@/lib/api-handler';
import { createPaystackCustomer } from '@/lib/paystack';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';

const PAYSTACK = 'https://api.paystack.co';

interface DedicatedAccount {
  account_name: string;
  account_number: string;
  bank: { name: string; slug: string };
  active?: boolean;
}

async function paystack<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${PAYSTACK}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${(await getSetting('PAYSTACK_SECRET_KEY')) ?? ''}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await res.json()) as { status: boolean; message: string; data: T };
  if (!body.status) throw new Error(body.message);
  return body.data;
}

/**
 * GET /api/wallet/funding-account
 * The customer's own bank account number for topping up their wallet by
 * transfer (a Paystack dedicated virtual account). Created on first request.
 * Money sent to it arrives as a charge.success webhook and is credited to
 * the wallet by the payment worker.
 *
 * Returns 503 { available: false } if dedicated accounts aren't enabled on
 * the Paystack business, so the app can offer card top-up only.
 */
export const GET = withAuth(async (req: NextRequest, ctx: ApiContext) => {
  const userId = ctx.user.sub;
  const log = logger.child({ requestId: ctx.requestId, route: 'wallet/funding-account', userId });

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, firstName: true, lastName: true, phone: true, isPhoneVerified: true, paystackCustomerCode: true },
  });
  if (!user) return NextResponse.json({ error: 'User not found' }, { status: 404 });

  if (!user.phone) {
    return NextResponse.json(
      { error: 'Add and verify your phone number to get a transfer account.', available: false, needsPhone: true },
      { status: 409 }
    );
  }

  try {
    let code = user.paystackCustomerCode;
    if (!code) {
      const customer = await createPaystackCustomer({ email: user.email, first_name: user.firstName, last_name: user.lastName, phone: user.phone });
      code = customer.customer_code;
      await prisma.user.update({ where: { id: userId }, data: { paystackCustomerCode: code } });
    }

    const customer = await paystack<{ dedicated_account?: DedicatedAccount | null }>(`/customer/${encodeURIComponent(code)}`);
    let account = customer.dedicated_account ?? null;

    if (!account) {
      account = await paystack<DedicatedAccount>('/dedicated_account', {
        method: 'POST',
        body: JSON.stringify({ customer: code, preferred_bank: process.env.PAYSTACK_DVA_BANK || 'wema-bank' }),
      });
      log.info('Dedicated account created');
    }

    return NextResponse.json({
      success: true,
      data: {
        available: true,
        bankName: account.bank.name,
        accountNumber: account.account_number,
        // Paystack names it "Company/Customer name": show the company only.
        accountName: account.account_name.split('/')[0].trim() || account.account_name,
      },
    });
  } catch (err) {
    const error = err as Error;
    log.warn({ error: error.message }, 'Dedicated account unavailable');
    return NextResponse.json({ error: 'Bank transfer top-up is not available right now.', available: false }, { status: 503 });
  }
});
