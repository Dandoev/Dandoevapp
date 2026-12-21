// ============================================================
// Sign-up verification: a 6-digit code by SMS (phone sign-up) or by email
// (email sign-up). The account is only created once the code is right.
// Codes live in Redis (see phone-verification.ts), keyed by the phone / email.
// ============================================================
import { z } from 'zod';
import { firstName, lastName, middleName } from './person-name';
import { normalizeNigerianPhone } from './phone-verification';

/** Accounts made with a phone number only get this placeholder email for the login. No mail is ever sent to it. */
export const PHONE_EMAIL_DOMAIN = 'phone.dandoev.app';

export function placeholderEmail(phone: string): string {
  return `${phone.replace(/\D/g, '')}@${PHONE_EMAIL_DOMAIN}`;
}

export function isPlaceholderEmail(email: string | null | undefined): boolean {
  return !!email && email.toLowerCase().endsWith(`@${PHONE_EMAIL_DOMAIN}`);
}

export type SignupChannel = 'phone' | 'email';

/** The Redis key owner for a password-reset code sent by SMS. */
export const resetCodeKey = (phone: string) => `reset:phone:${phone}`;

/** The Redis key owner for a sign-up code. */
export const signupCodeKey = (channel: SignupChannel, target: string) => `signup:${channel}:${target}`;

// Names: Surname, First name and an optional Middle name, as on the NIN slip.
const email = z.string().trim().toLowerCase().email('Enter a valid email address').max(255);

export const sendCodeSchema = z.discriminatedUnion('channel', [
  z.object({ channel: z.literal('phone'), phone: z.string().min(10).max(20) }),
  z.object({ channel: z.literal('email'), email }),
]);

export const completeSignupSchema = z.object({
  channel: z.enum(['phone', 'email']),
  phone: z.string().max(20).optional(),
  email: email.optional(),
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code'),
  firstName,
  lastName, // surname
  middleName,
  password: z.string().min(8, 'Use at least 8 characters').max(128),
});

/** The phone / email the code was sent to, normalised; null when missing or invalid. */
export function signupTarget(channel: SignupChannel, input: { phone?: string; email?: string }): string | null {
  if (channel === 'phone') return input.phone ? normalizeNigerianPhone(input.phone) : null;
  const e = input.email?.trim().toLowerCase();
  return e && /^\S+@\S+\.\S+$/.test(e) && !isPlaceholderEmail(e) ? e : null;
}

export function maskEmail(e: string): string {
  const [user, domain] = e.split('@');
  return `${user.slice(0, 2)}${'•'.repeat(Math.max(1, Math.min(6, user.length - 2)))}@${domain}`;
}

export function codeEmailHtml(code: string, minutes: number): string {
  return `<div style="font-family:Arial,sans-serif;font-size:16px;color:#15162B">
  <p>Welcome to DandoEV.</p>
  <p>Your code is:</p>
  <p style="font-size:32px;font-weight:bold;letter-spacing:6px">${code}</p>
  <p>Type it in the app to finish creating your account. It expires in ${minutes} minutes.</p>
  <p style="color:#5E5E6E;font-size:13px">If you didn't ask for this, ignore this email. Never share this code with anyone.</p>
</div>`;
}
