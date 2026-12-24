import { NextRequest, NextResponse } from 'next/server';
import { verifySupabaseToken, extractBearerToken } from '@/lib/auth';
import prisma from '@/lib/prisma';
import { ensureUserProfile } from '@/lib/user-profile';
import { isPlaceholderEmail } from '@/lib/signup-verification';
import { backfillProfile } from '@/lib/profile-backfill';
import { viewableUrl } from '@/lib/storage';
import { nameLock } from '@/lib/name-change';

export async function GET(req: NextRequest) {
  try {
    const authHeader = req.headers.get('authorization');
    const token = extractBearerToken(authHeader) || req.cookies.get('token')?.value;

    if (!token) {
      return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
    }

    const decoded = await verifySupabaseToken(token);
    if (!decoded) {
      return NextResponse.json({ error: 'Invalid or expired session' }, { status: 401 });
    }

    await ensureUserProfile(decoded);

    const found = await prisma.user.findUnique({
      where: { id: decoded.sub },
      select: {
        id: true,
        email: true,
        firstName: true,
        lastName: true,
        middleName: true,
        phone: true,
        role: true,
        customerStatus: true,
        kycStatus: true,
        profileImageUrl: true,
        isEmailVerified: true,
        isPhoneVerified: true,
        createdAt: true,
        lastLoginAt: true,
        // For filling in the application form
        dateOfBirth: true,
        address: true,
        city: true,
        state: true,
        workAreas: true,
        bankName: true,
        bankAccountName: true,
        bvnVerified: true,
        ninVerified: true,
      },
    });

    if (!found) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 });
    }
    // Older accounts: fill an empty date of birth / address from earlier records.
    const user = await backfillProfile(found.id, found);

    // Phone-only accounts have a placeholder login email: don't show it.
    // The profile photo is private: send a link that works for an hour.
    const [photoUrl, locked] = await Promise.all([
      viewableUrl(user.profileImageUrl, 3600).catch(() => null),
      nameLock(user), // whether they can still correct their own name
    ]);
    return NextResponse.json({ user: { ...user, profileImageUrl: photoUrl, nameLock: locked, email: isPlaceholderEmail(user.email) ? null : user.email, phoneOnly: isPlaceholderEmail(user.email) } });
  } catch (error: any) {
    return NextResponse.json({ error: 'Authentication internal error' }, { status: 500 });
  }
}
