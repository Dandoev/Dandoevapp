import { NextRequest, NextResponse } from 'next/server';
import { withRoles } from '@/lib/api-handler';
import prisma from '@/lib/prisma';

const placeholder = (e: string) => /@phone\.dandoev\./.test(e);

/**
 * GET /api/admin/staff/search?q=… — people who already have a DandoEV account, by name, email
 * or phone, to pick from when giving a staff role. Only existing accounts come back: someone
 * new signs up (and verifies their email or phone) first.
 */
export const GET = withRoles(['super_admin'], async (req: NextRequest) => {
  const q = (req.nextUrl.searchParams.get('q') || '').trim();
  if (q.length < 2) return NextResponse.json({ success: true, data: [] });

  const digits = q.replace(/\D/g, '');
  const local = digits.startsWith('234') ? digits.slice(3) : digits.startsWith('0') ? digits.slice(1) : digits;
  const words = q.split(/\s+/).filter(Boolean).slice(0, 3);

  const users = await prisma.user.findMany({
    where: {
      NOT: { email: { endsWith: '@deleted.invalid' } },
      AND: [{
        OR: [
          { email: { contains: q, mode: 'insensitive' } },
          ...(local.length >= 4 ? [{ phone: { contains: local } }] : []),
          ...(words.length
            ? [{ AND: words.map((w) => ({ OR: [{ firstName: { contains: w, mode: 'insensitive' as const } }, { lastName: { contains: w, mode: 'insensitive' as const } }] })) }]
            : []),
        ],
      }],
    },
    select: { id: true, firstName: true, lastName: true, email: true, phone: true, role: true, isEmailVerified: true, isPhoneVerified: true },
    orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
    take: 8,
  });
  return NextResponse.json({
    success: true,
    data: users.map((u) => ({ id: u.id, name: `${u.firstName} ${u.lastName}`.trim(), email: placeholder(u.email) ? null : u.email, phone: u.phone, role: u.role, verified: u.isEmailVerified || u.isPhoneVerified })),
  });
});
