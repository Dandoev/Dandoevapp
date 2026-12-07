// ============================================================
// One person, one account: a BVN or NIN verified on one DandoEv account can't be used
// on another. BVN/NIN are stored encrypted with a random IV, so they can't be searched;
// alongside them we keep a keyed one-way fingerprint (HMAC-SHA256) that can't be turned
// back into the number but shows when the same number comes again.
// Staff free a number by resetting KYC on, or deleting, the other account.
// ============================================================
import crypto from 'crypto';
import prisma from './prisma';

function hashKey(): Buffer {
  const raw = process.env.FIELD_ENCRYPTION_KEY?.trim();
  if (!raw) throw new Error('FIELD_ENCRYPTION_KEY is not set');
  return Buffer.from(`identity-fingerprint:${raw}`);
}

/** Fingerprint of a BVN or NIN (digits only). */
export function identityHash(kind: 'bvn' | 'nin', value: string): string {
  return crypto.createHmac('sha256', hashKey()).update(`${kind}:${value.replace(/\D/g, '')}`).digest('hex');
}

export class IdentityInUseError extends Error {
  constructor(public readonly kind: 'bvn' | 'nin') {
    super(`This ${kind === 'bvn' ? 'BVN' : 'NIN'} is already used on another DandoEV account. Please contact DandoEV support.`);
    this.name = 'IdentityInUseError';
  }
}

/** Another live (not deleted) account already holds this BVN / NIN? */
export async function identityTakenByOther(userId: string, kind: 'bvn' | 'nin', value: string): Promise<boolean> {
  const hash = identityHash(kind, value);
  const other = await prisma.user.findFirst({
    where: {
      id: { not: userId },
      NOT: { email: { endsWith: '@deleted.invalid' } },
      ...(kind === 'bvn' ? { bvnHash: hash } : { ninHash: hash }),
    },
    select: { id: true },
  });
  return !!other;
}

/** Throws IdentityInUseError when another account already holds the number. */
export async function assertIdentityFree(userId: string, kind: 'bvn' | 'nin', value: string | null | undefined): Promise<void> {
  if (!value || !/^\d{11}$/.test(value.replace(/\D/g, ''))) return;
  if (await identityTakenByOther(userId, kind, value)) throw new IdentityInUseError(kind);
}

/** The fields to save with a BVN / NIN on the user. */
export const bvnHashField = (bvn: string | null | undefined) => (bvn ? { bvnHash: identityHash('bvn', bvn) } : {});
export const ninHashField = (nin: string | null | undefined) => (nin ? { ninHash: identityHash('nin', nin) } : {});
