// ============================================================
// Shared helpers for the BVN verification endpoints
// ============================================================
import { NextResponse } from 'next/server';
import prisma from './prisma';
import { MonoLookupError } from './mono';

/** Mono sessions last 10 minutes; we expire ours slightly earlier. */
export const BVN_SESSION_MINUTES = 9;
/** Wrong-code attempts allowed per verification before starting again. */
export const MAX_OTP_ATTEMPTS = 5;
/** Lookups a customer may start per hour (each one is billed by Mono). */
export const BVN_STARTS_PER_HOUR = 5;

/** Load a verification that belongs to this user, marking it expired if its session ran out. */
export async function loadOwnVerification(id: string, userId: string) {
  const v = await prisma.bvnVerification.findUnique({ where: { id } });
  if (!v || v.userId !== userId) return null;

  if ((v.status === 'initiated' || v.status === 'otp_sent') && v.sessionExpiresAt < new Date()) {
    return prisma.bvnVerification.update({
      where: { id },
      data: { status: 'expired', monoSessionId: null, completedAt: new Date() },
    });
  }
  return v;
}

/** Turn a Mono error into a message the customer can act on. */
export function monoErrorResponse(error: unknown, fallback: string) {
  if (error instanceof MonoLookupError) {
    if (error.status === 503) {
      return NextResponse.json({ error: 'BVN verification is not available right now. Please try again later.' }, { status: 503 });
    }
    if (error.status >= 400 && error.status < 500) {
      return NextResponse.json({ error: error.message || fallback }, { status: 400 });
    }
  }
  return NextResponse.json({ error: fallback }, { status: 502 });
}

export function publicStatus(v: {
  id: string;
  status: string;
  bvnLast4: string;
  otpMethod: string | null;
  sessionExpiresAt: Date;
  nameMatched: boolean | null;
  dobMatched: boolean | null;
  ninMatched: boolean | null;
}) {
  return {
    verificationId: v.id,
    status: v.status,
    bvnLast4: v.bvnLast4,
    otpMethod: v.otpMethod,
    expiresAt: v.sessionExpiresAt.toISOString(),
    nameMatched: v.nameMatched,
    dobMatched: v.dobMatched,
    ninMatched: v.ninMatched,
  };
}
