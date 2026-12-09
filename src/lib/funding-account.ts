// ============================================================
// The customer's own bank account number for topping up their wallet by transfer:
// a Paystack dedicated virtual account (Wema Bank by default). Created as soon as the
// customer has a verified phone number (at sign-up, or when they verify one later),
// and on first request from the wallet screen if that didn't work then.
// Money sent to it arrives as a charge.success webhook and is credited to the wallet.
// ============================================================
import { getSetting } from './integration-settings';
import { createPaystackCustomer } from './paystack';
import prisma from './prisma';
import logger from './logger';

const PAYSTACK = 'https://api.paystack.co';

interface DedicatedAccount {
  account_name: string;
  account_number: string;
  bank: { name: string; slug: string };
  active?: boolean;
}

export interface FundingAccount {
  bankName: string;
  accountNumber: string;
  accountName: string;
}

export class FundingAccountError extends Error {
  constructor(message: string, public readonly reason: 'not_found' | 'needs_phone' | 'unavailable') {
    super(message);
    this.name = 'FundingAccountError';
  }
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

/** The customer's transfer account, created with Paystack if they don't have one yet. */
export async function ensureFundingAccount(userId: string): Promise<FundingAccount> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { email: true, firstName: true, lastName: true, phone: true, paystackCustomerCode: true },
  });
  if (!user) throw new FundingAccountError('User not found', 'not_found');
  if (!user.phone) throw new FundingAccountError('Add and verify your phone number to get a transfer account.', 'needs_phone');

  try {
    let code = user.paystackCustomerCode;
    if (!code) {
      const customer = await createPaystackCustomer({ email: user.email, first_name: user.firstName, last_name: user.lastName, phone: user.phone });
      code = customer.customer_code;
      await prisma.user.update({ where: { id: userId }, data: { paystackCustomerCode: code } });
    }

    const customer = await paystack<{ dedicated_account?: DedicatedAccount | null; phone?: string | null; first_name?: string | null; last_name?: string | null }>(`/customer/${encodeURIComponent(code)}`);
    let account = customer.dedicated_account ?? null;
    if (!account) {
      // Paystack only opens a transfer account for a customer with a phone number (and name).
      // Customers made before the phone was added (e.g. email sign-ups) don't have one there yet.
      if (!customer.phone || !customer.first_name || !customer.last_name) {
        await paystack(`/customer/${encodeURIComponent(code)}`, {
          method: 'PUT',
          body: JSON.stringify({ phone: user.phone, first_name: user.firstName, last_name: user.lastName }),
        });
        logger.info({ userId }, 'Paystack customer given phone and name for a transfer account');
      }
      account = await paystack<DedicatedAccount>('/dedicated_account', {
        method: 'POST',
        body: JSON.stringify({ customer: code, preferred_bank: process.env.PAYSTACK_DVA_BANK || 'wema-bank' }),
      });
      logger.info({ userId }, 'Dedicated account created');
    }

    return {
      bankName: account.bank.name,
      accountNumber: account.account_number,
      // Paystack names it "Company/Customer name": show the company only.
      accountName: account.account_name.split('/')[0].trim() || account.account_name,
    };
  } catch (err) {
    logger.warn({ userId, error: (err as Error).message }, 'Dedicated account unavailable');
    throw new FundingAccountError('Bank transfer top-up is not available right now.', 'unavailable');
  }
}

/**
 * Sign-up / phone verified: create the account in the background. Never fails the caller;
 * if Paystack is down, the wallet screen creates it on first view instead.
 */
export function createFundingAccountInBackground(userId: string) {
  ensureFundingAccount(userId).catch((error) =>
    logger.warn({ userId, error: (error as Error).message }, 'Could not create the transfer account at sign-up')
  );
}
