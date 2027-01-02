// ============================================================
// Staff editing a customer's details: name, phone, email, date of birth, home address.
//   - Only the fields sent are changed, with a reason, and it's all in the audit log.
//   - The phone number and email are how the customer signs in, so the login is kept in step.
//   - Paystack knows the customer by email: bank transfers into their account are matched on it,
//     and saved cards / direct debits are charged with it. Once they have any of those the
//     email can't be changed here, or their money would stop arriving.
// The name itself is changed by name-change.ts.
// ============================================================
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import prisma from './prisma';
import { readBirthday } from './birthday';
import { NIGERIAN_STATES } from './constants';
import { pushNotices, saveNotice, type Notice } from './customer-notice';
import { changeName, nameSchema } from './name-change';
import { maskPhone, normalizeNigerianPhone } from './phone-verification';
import { isPlaceholderEmail, maskEmail, placeholderEmail } from './signup-verification';
import { supabaseAdmin } from './supabase';

export class CustomerDetailsError extends Error {
  constructor(message: string, public readonly status = 409) { super(message); }
}

export const customerDetailsSchema = z.object({
  name: nameSchema.optional(),
  phone: z.string().trim().max(20).optional(),
  email: z.string().trim().toLowerCase().email('Enter a valid email address').max(255)
    .refine((e) => !isPlaceholderEmail(e) && !e.endsWith('@deleted.invalid'), 'Enter a valid email address').optional(),
  dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Check the date of birth.').optional(),
  address: z.object({
    address: z.string().trim().min(8, 'Type the full address: house number, street and area').max(300),
    city: z.string().trim().min(2, 'Type the town or city').max(100),
    state: z.string().trim().refine((s) => NIGERIAN_STATES.includes(s), 'Choose the state'),
  }).optional(),
  reason: z.string().trim().min(5, 'Give a short reason (it goes in the audit log).').max(300),
});
export type CustomerDetailsInput = z.infer<typeof customerDetailsSchema>;

/** Nothing at Paystack depends on the email yet. Also a condition on the update itself. */
const EMAIL_FREE = { paystackCustomerCode: null, paystackAuthCode: null, debitMandates: { none: { provider: 'paystack' } } } satisfies Prisma.UserWhereInput;
const EMAIL_LOCKED = "This customer's transfer account, card or direct debit is tied to their email at Paystack, so it can't be changed.";

const day = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

/** What the edit form shows. */
export async function getCustomerDetails(userId: string) {
  const [user, free, nin, bvn] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { firstName: true, lastName: true, middleName: true, role: true, email: true, phone: true, dateOfBirth: true, address: true, city: true, state: true, ninVerified: true, bvnVerified: true },
    }),
    prisma.user.findFirst({ where: { id: userId, ...EMAIL_FREE }, select: { id: true } }),
    prisma.smileIdJob.findFirst({ where: { userId, nimcFullName: { not: null } }, orderBy: { createdAt: 'desc' }, select: { nimcFullName: true } }),
    prisma.bvnVerification.findFirst({ where: { userId, bvnFullName: { not: null } }, orderBy: { createdAt: 'desc' }, select: { bvnFullName: true } }),
  ]);
  if (!user || user.role !== 'customer' || user.email.endsWith('@deleted.invalid')) throw new CustomerDetailsError('Customer not found', 404);
  return {
    ...user,
    email: isPlaceholderEmail(user.email) ? null : user.email,
    dateOfBirth: day(user.dateOfBirth),
    emailLocked: !free,
    ninName: nin?.nimcFullName ?? null,
    bvnName: bvn?.bvnFullName ?? null,
  };
}

export async function editCustomerDetails(userId: string, input: CustomerDetailsInput, actor: { id: string; ip?: string | null; ua?: string | null }) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { role: true, firstName: true, lastName: true, middleName: true, email: true, phone: true, dateOfBirth: true, address: true, city: true, state: true },
  });
  if (!user || user.email.endsWith('@deleted.invalid')) throw new CustomerDetailsError('Customer not found', 404);
  if (user.role !== 'customer') throw new CustomerDetailsError('Only customer details are changed here.', 403);

  const data: Prisma.UserUpdateManyMutationInput = {};
  const log: string[] = [];
  const told: string[] = [];

  let phone: string | undefined;
  if (input.phone !== undefined) {
    const p = normalizeNigerianPhone(input.phone);
    if (!p) throw new CustomerDetailsError('Enter a Nigerian mobile number, like 0803 123 4567.', 400);
    if (p !== user.phone) {
      // isPhoneVerified stays as it is: clearing it would lock a phone sign-up out of their account.
      phone = p;
      data.phone = p;
      log.push(`phone from ${user.phone ? maskPhone(user.phone) : 'none'} to ${maskPhone(p)}`);
      told.push('phone number');
    }
  }

  let email: string | undefined;
  if (input.email !== undefined && input.email !== user.email) {
    email = input.email;
    data.isEmailVerified = false; // staff typed it; the customer hasn't confirmed it
    log.push(`email from ${isPlaceholderEmail(user.email) ? 'none' : maskEmail(user.email)} to ${maskEmail(email)}`);
    told.push('email');
  }
  const emailAsked = email !== undefined;

  if (input.dateOfBirth !== undefined && input.dateOfBirth !== day(user.dateOfBirth)) {
    const b = readBirthday(input.dateOfBirth);
    if (!b.date) throw new CustomerDetailsError(b.error.replace('You must', 'The customer must'), 400);
    data.dateOfBirth = b.date;
    log.push(`date of birth from ${day(user.dateOfBirth) ?? 'none'} to ${input.dateOfBirth}`);
    told.push('date of birth');
  }

  const a = input.address;
  if (a && (a.address !== user.address || a.city !== user.city || a.state !== user.state)) {
    Object.assign(data, a);
    const line = (x: { address: string | null; city: string | null; state: string | null }) => [x.address, x.city, x.state].filter(Boolean).join(', ') || 'none';
    log.push(`home address from "${line(user)}" to "${line(a)}"`);
    told.push('home address');
  }

  const n = input.name;
  const renamed = !!n && (n.firstName !== user.firstName || n.lastName !== user.lastName || (n.middleName !== undefined && n.middleName !== (user.middleName ?? '')));
  if (!log.length && !renamed) throw new CustomerDetailsError('Nothing was changed.', 400);

  if (log.length) {
    const free = !!(await prisma.user.findFirst({ where: { id: userId, ...EMAIL_FREE }, select: { id: true } }));
    if (emailAsked && !free) throw new CustomerDetailsError(EMAIL_LOCKED);
    // A phone sign-up's login is named after the number: move it too where that's safe, so the old number can be used again.
    if (phone && !emailAsked && free && isPlaceholderEmail(user.email)) email = placeholderEmail(phone);
    if (email) data.email = email;

    const outbox: Notice[] = [];
    try {
      await prisma.$transaction(async (tx) => {
        const done = await tx.user.updateMany({ where: { id: userId, ...(email ? EMAIL_FREE : {}) }, data });
        if (!done.count) throw new CustomerDetailsError(EMAIL_LOCKED);
        await tx.auditLog.create({
          data: {
            userId: actor.id, action: 'customer_details_edited', resource: 'user', resourceId: userId,
            ipAddress: actor.ip ?? null, userAgent: actor.ua ?? null,
            details: `Changed ${log.join('; ')}. Reason: ${input.reason}`,
          },
        });
        await saveNotice(tx, {
          userId, type: 'details_changed', title: 'Your details were changed',
          message: `Our team updated your ${told.join(', ').replace(/, ([^,]*)$/, ' and $1')}.${phone ? ` Your phone number is now the one ending ${phone.slice(-4)}.` : ''} If you didn't ask for this, please contact us straight away.`,
        }, outbox);
        // Last, so that if the login can't be changed nothing else is either.
        if (email) {
          const { error } = await supabaseAdmin.auth.admin.updateUserById(userId, {
            email, email_confirm: true, ...(phone ? { user_metadata: { phone } } : {}),
          });
          if (error) {
            throw /already|exists/i.test(error.message)
              ? new CustomerDetailsError('That email or phone number already has another account.')
              : new CustomerDetailsError('The customer\'s login could not be updated, so nothing was changed. Please try again.', 502);
          }
        }
      }, { timeout: 20_000 });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') throw new CustomerDetailsError('That email or phone number already has another account.');
      throw error;
    }
    pushNotices(outbox);
  }

  if (renamed) await changeName({ userId, ...n, actor, staffReason: input.reason });
}
