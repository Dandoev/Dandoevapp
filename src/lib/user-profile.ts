// ============================================================
// User Profile Provisioning
// Accounts created directly through Supabase Auth (e.g. the mobile app's
// signup screen) have a login but no row in our `users` table. Every API
// that touches wallets, loans or notifications needs that row, so we create
// it on the first authenticated request.
// ============================================================
import prisma from './prisma';
import logger from './logger';
import { welcomeNotice } from './customer-notice';
import type { JwtPayload } from './auth';

// Per-process cache of user IDs already known to have a profile,
// so the common case costs no extra database query.
const knownProfiles = new Set<string>();
// Deleted accounts: their sign-in token can stay valid for a while after deletion.
const deletedProfiles = new Set<string>();

/** The account was deleted (by staff or at the customer's request). */
export function isDeletedProfile(userId: string): boolean {
  return deletedProfiles.has(userId);
}

function clean(value: string | undefined, fallback: string): string {
  const trimmed = value?.trim().slice(0, 100);
  return trimmed || fallback;
}

/**
 * Ensure the authenticated user has a profile row. Never throws:
 * a provisioning failure is logged and the request continues.
 */
export async function ensureUserProfile(user: JwtPayload): Promise<void> {
  if (knownProfiles.has(user.sub) || deletedProfiles.has(user.sub)) return;

  try {
    const existing = await prisma.user.findUnique({
      where: { id: user.sub },
      select: { id: true, email: true },
    });
    if (existing?.email.endsWith('@deleted.invalid')) {
      deletedProfiles.add(user.sub);
      return;
    }

    if (!existing) {
      if (!user.email) {
        logger.warn({ userId: user.sub }, 'Cannot provision profile: login has no email');
        return;
      }

      const firstName = clean(user.firstName, 'DandoEv');
      await prisma.$transaction([
        prisma.user.create({
          data: {
            id: user.sub, // same UUID as the Supabase login
            email: user.email.toLowerCase(),
            firstName,
            lastName: clean(user.lastName, 'Customer'),
            passwordHash: 'SUPABASE_AUTH',
            role: 'customer', // never trust client-supplied metadata for roles
            customerStatus: 'registered',
          },
          select: { id: true },
        }),
        // App sign-ups land here on their first request: greet them in Activity.
        prisma.notification.create({ data: welcomeNotice(user.sub, firstName) }),
      ]);
      logger.info({ userId: user.sub }, 'Provisioned missing user profile');
    }

    knownProfiles.add(user.sub);
  } catch (error: any) {
    if (error?.code === 'P2002') {
      // Created concurrently by another request, or the email belongs to an older profile row.
      logger.warn({ userId: user.sub, target: error.meta?.target }, 'Profile provisioning hit a unique constraint');
      return;
    }
    logger.error({ userId: user.sub, error: error?.message }, 'Failed to provision user profile');
  }
}

/** Forget a cached profile (call after account deletion). */
export function forgetUserProfile(userId: string): void {
  knownProfiles.delete(userId);
  // Called when the account is deleted: refuse its remaining sign-in token straight away.
  deletedProfiles.add(userId);
}
