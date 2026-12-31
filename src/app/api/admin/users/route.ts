import { NextRequest, NextResponse } from 'next/server';
import { withRoles, type ApiContext } from '@/lib/api-handler';
import prisma from '@/lib/prisma';
import logger from '@/lib/logger';
import { customerStatusNow } from '@/lib/admin-figures';
import { UserRole, CustomerStatus, KycStatus } from '@prisma/client';

/**
 * GET /api/admin/users — List and filter users
 */
export const GET = withRoles(
  ['super_admin', 'compliance_officer', 'finance_admin', 'operations_admin'],
  async (req: NextRequest, ctx: ApiContext) => {
    const { searchParams } = new URL(req.url);
    const page = parseInt(searchParams.get('page') || '1');
    const limit = Math.min(500, Math.max(1, parseInt(searchParams.get('limit') || '200')));
    const role = searchParams.get('role') as UserRole | null;
    const customerStatus = searchParams.get('customerStatus') as CustomerStatus | null;
    const kycStatus = searchParams.get('kycStatus') as KycStatus | null;
    const search = searchParams.get('search') || '';

    const skip = (page - 1) * limit;

    try {
      // Accounts that were deleted (personal data erased) are not listed.
      const where: any = { NOT: { email: { endsWith: '@deleted.invalid' } } };
      if (role) where.role = role;
      if (customerStatus) where.customerStatus = customerStatus;
      if (kycStatus) where.kycStatus = kycStatus;
      if (search) {
        where.OR = [
          { firstName: { contains: search, mode: 'insensitive' } },
          { lastName: { contains: search, mode: 'insensitive' } },
          { email: { contains: search, mode: 'insensitive' } },
          { phone: { contains: search, mode: 'insensitive' } },
        ];
      }

      const [users, total] = await Promise.all([
        prisma.user.findMany({
          where,
          skip,
          take: limit,
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            email: true,
            phone: true,
            firstName: true,
            lastName: true,
            role: true,
            customerStatus: true,
            kycStatus: true,
            createdAt: true,
            monoStatus: true,
            loans: { where: { status: { in: ['active', 'defaulted'] } }, select: { status: true } },
          },
        }),
        prisma.user.count({ where }),
      ]);

      // The real numbers for the cards at the top of Users.
      const live = { NOT: { email: { endsWith: '@deleted.invalid' } } };
      const [customers, staff, bnplActive, suspended] = await Promise.all([
        prisma.user.count({ where: { ...live, role: 'customer' } }),
        prisma.user.count({ where: { ...live, role: { not: 'customer' } } }),
        prisma.user.count({ where: { ...live, role: 'customer', loans: { some: { status: { in: ['approved', 'active', 'defaulted'] } } } } }),
        prisma.user.count({ where: { ...live, customerStatus: 'suspended' } }),
      ]);

      return NextResponse.json({
        success: true,
        data: users.map(({ loans, ...u }) => ({ ...u, customerStatus: customerStatusNow(u.customerStatus, loans), email: /@phone\.dandoev\./.test(u.email) ? null : u.email })),
        summary: { customers, staff, bnplActive, suspended },
        pagination: {
          total,
          page,
          limit,
          totalPages: Math.ceil(total / limit),
        },
      });
    } catch (error) {
      logger.error({ error }, 'Failed to fetch admin users');
      return NextResponse.json({ error: 'Failed to fetch users' }, { status: 500 });
    }
  }
);
