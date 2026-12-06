import prisma from './prisma';

export type SignInReview = 'confirmed' | 'disowned';

/**
 * The customer's answers to "Was this you?" are kept in the audit log
 * (action sign_in_confirmed / sign_in_disowned, resourceId = sign-in event id),
 * so admins see them alongside everything else.
 */
export async function reviewedSignInIds(userId: string, eventIds: string[]): Promise<Map<string, SignInReview>> {
  if (eventIds.length === 0) return new Map();
  const logs = await prisma.auditLog.findMany({
    where: { userId, resource: 'sign_in_event', resourceId: { in: eventIds }, action: { in: ['sign_in_confirmed', 'sign_in_disowned'] } },
    select: { resourceId: true, action: true },
  });
  return new Map(logs.map((l) => [l.resourceId!, l.action === 'sign_in_confirmed' ? 'confirmed' : 'disowned']));
}
