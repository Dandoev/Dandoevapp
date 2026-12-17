import { api } from './api';
import { biometrics, hasSeen } from './security';
import { pushPermission } from './usePushNotifications';
import type { Me } from './types';
import type { Nav } from '../navigation';

/** The one-time steps after signing up or in, in order (design 3.4, 3.18, 3.37). */
export const SETUP_STEPS = ['VerifyPhone', 'AboutYou', 'EnableBiometrics', 'NotificationPermission'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

async function needed(step: SetupStep): Promise<boolean> {
  // Phone number and "About you" are part of sign-up: required, so never skipped as "seen".
  if (step !== 'VerifyPhone' && step !== 'AboutYou' && (await hasSeen(step))) return false;
  switch (step) {
    case 'VerifyPhone': {
      const me = await api<{ user: Me }>('/api/auth/me').then(r => r.user).catch(() => null);
      return !!me && !me.isPhoneVerified;
    }
    case 'AboutYou': {
      // Only straight after sign-up. Older accounts aren't stopped at sign-in: they're told
      // "Your details are not complete" when they choose a plan, and fix it in Profile.
      const me = await api<{ user: Me }>('/api/auth/me').then(r => r.user).catch(() => null);
      const isNew = !!me?.createdAt && Date.now() - new Date(me.createdAt).getTime() < 2 * 86_400_000;
      return !!me && isNew && (!me.dateOfBirth || !me.address || !me.state);
    }
    case 'EnableBiometrics':
      return (await biometrics()).available;
    case 'NotificationPermission':
      return (await pushPermission()) === 'undetermined';
  }
}

/**
 * Which of those still run straight after sign-up / sign-in: none. After the sign-up code
 * (phone or email) the customer goes straight to Home. The rest happens later:
 * - date of birth, address, town and state: Profile → Edit profile, and asked as the first
 *   step of KYC when missing (EditProfile in "kyc" mode);
 * - phone number check (email sign-ups): also in KYC;
 * - Face ID / fingerprint: Profile;
 * - notifications: the phone's own prompt, once, on Home (askForNotificationsOnce).
 */
const RUN_AFTER_SIGN_UP: readonly SetupStep[] = [];

/** The steps still to show, so screens can say "Step 2 of 3". */
export async function remainingSetup(after?: SetupStep): Promise<SetupStep[]> {
  const from = after ? SETUP_STEPS.indexOf(after) + 1 : 0;
  const out: SetupStep[] = [];
  for (const s of SETUP_STEPS.slice(from)) if (RUN_AFTER_SIGN_UP.includes(s) && (await needed(s))) out.push(s);
  return out;
}

type ResetNav = Pick<Nav, 'reset'>;

/** Go to the next setup step still needed, or home when there are none. */
export async function continueSetup(nav: ResetNav, after?: SetupStep) {
  const [next] = await remainingSetup(after).catch(() => [] as SetupStep[]);
  if (next) nav.reset(next, { setup: true });
  else nav.reset('Main');
}
