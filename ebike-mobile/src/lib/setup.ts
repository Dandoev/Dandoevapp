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
      const me = await api<{ user: Me }>('/api/auth/me').then(r => r.user).catch(() => null);
      return !!me && (!me.dateOfBirth || !me.address || !me.state);
    }
    case 'EnableBiometrics':
      return (await biometrics()).available;
    case 'NotificationPermission':
      return (await pushPermission()) === 'undetermined';
  }
}

/** The steps still to show, so screens can say "Step 2 of 3". */
export async function remainingSetup(after?: SetupStep): Promise<SetupStep[]> {
  const from = after ? SETUP_STEPS.indexOf(after) + 1 : 0;
  const out: SetupStep[] = [];
  for (const s of SETUP_STEPS.slice(from)) if (await needed(s)) out.push(s);
  return out;
}

type ResetNav = Pick<Nav, 'reset'>;

/** Go to the next setup step still needed, or home when there are none. */
export async function continueSetup(nav: ResetNav, after?: SetupStep) {
  const [next] = await remainingSetup(after).catch(() => [] as SetupStep[]);
  if (next) nav.reset(next, { setup: true });
  else nav.reset('Main');
}
