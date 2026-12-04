// ============================================================
// Older accounts were made before "About you" was part of sign-up, so their
// date of birth / address can be empty. Fill the gaps from what we already
// hold, so they aren't asked again:
//   date of birth  ← the BVN record (BvnVerification.bvnDob)
//   address        ← a previous address check, or a previous home delivery
// Only empty fields are filled; nothing the customer typed is overwritten.
// ============================================================
import prisma from './prisma';
import logger from './logger';

type Profile = { dateOfBirth: Date | null; address: string | null; city: string | null; state: string | null };

const parseDob = (s: string | null | undefined): Date | null => {
  if (!s || !/^\d{4}-\d{2}-\d{2}/.test(s)) return null;
  const d = new Date(`${s.slice(0, 10)}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** Returns the profile with any gaps filled (and saved). */
export async function backfillProfile<T extends Profile>(userId: string, user: T): Promise<T> {
  const needDob = !user.dateOfBirth;
  const needAddress = !user.address || !user.state;
  if (!needDob && !needAddress) return user;

  try {
    const [bvn, visit, order] = await Promise.all([
      needDob
        ? prisma.bvnVerification.findFirst({ where: { userId, bvnDob: { not: null } }, orderBy: { createdAt: 'desc' }, select: { bvnDob: true } })
        : null,
      needAddress
        ? prisma.addressVerification.findFirst({
            where: { userId },
            orderBy: { createdAt: 'desc' },
            select: { flatNumber: true, buildingNumber: true, street: true, city: true, state: true },
          })
        : null,
      needAddress
        ? prisma.order.findFirst({
            where: { userId, deliveryAddress: { not: null }, deliveryState: { not: null } },
            orderBy: { createdAt: 'desc' },
            select: { deliveryAddress: true, deliveryCity: true, deliveryState: true },
          })
        : null,
    ]);

    const data: Partial<Profile> = {};
    const dob = parseDob(bvn?.bvnDob);
    if (needDob && dob) data.dateOfBirth = dob;
    if (needAddress) {
      if (visit?.street && visit.state) {
        data.address = [visit.flatNumber, visit.buildingNumber, visit.street].filter(Boolean).join(' ').trim();
        data.city = user.city || visit.city || null;
        data.state = visit.state;
      } else if (order?.deliveryAddress && order.deliveryState) {
        data.address = order.deliveryAddress;
        data.city = user.city || order.deliveryCity || null;
        data.state = order.deliveryState;
      }
    }
    if (!Object.keys(data).length) return user;

    await prisma.user.update({ where: { id: userId }, data });
    logger.info({ userId, filled: Object.keys(data) }, 'Filled profile gaps from earlier records');
    return { ...user, ...data };
  } catch (error: any) {
    logger.warn({ userId, error: error.message }, 'Profile backfill failed');
    return user;
  }
}
