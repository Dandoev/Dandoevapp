import { beforeEach, describe, expect, it, vi } from 'vitest';

type Rep = { status: string; lateFee: number };
type Plan = { id: string; userId: string; status: string; adminNotes: string | null; disbursedAt: Date | null; repayments: Rep[]; case: { id: string; status: string } | null };
const db = vi.hoisted(() => ({ plans: [] as unknown[], sent: [] as string[], audits: [] as string[] }));
const plans = () => db.plans as Plan[];

// Applies the parts of the filter that matter here: status, whose plan, bike received, nothing overdue.
const matches = (p: Plan, w: any) =>
  p.status === w.status && !!p.disbursedAt && (!w.id || p.id === w.id) && (!w.userId || p.userId === w.userId)
  && !p.repayments.some((r) => r.status !== w.repayments.none.status.not && (r.status === w.repayments.none.OR[0].status || r.lateFee > w.repayments.none.OR[1].lateFee.gt));

vi.mock('@/lib/queue', () => ({ enqueueNotification: async (n: { type: string }) => { db.sent.push(n.type); } }));
vi.mock('@/lib/prisma', () => {
  const tx = {
    loan: {
      findMany: async ({ where }: any) => plans().filter((p) => matches(p, where)).map((p) => ({ ...p })),
      updateMany: async ({ where, data }: any) => { const hit = plans().filter((p) => matches(p, where)); hit.forEach((p) => Object.assign(p, data)); return { count: hit.length }; },
    },
    recoveryCase: {
      findFirst: async ({ where }: any) => { const c = plans().find((p) => p.id === where.loanId)?.case; return c && where.status.in.includes(c.status) ? c : null; },
      update: async ({ where, data }: any) => { plans().find((p) => p.case?.id === where.id)!.case!.status = data.status; },
    },
    auditLog: { create: async ({ data }: any) => { db.audits.push(data.action); } },
  };
  return { default: { ...tx, $transaction: async (fn: any) => fn(tx) } };
});

import { restoreCaughtUpPlans } from '@/lib/plan-recovery';

const plan = (id: string, repayments: Rep[], extra: Partial<Plan> = {}): Plan =>
  ({ id, userId: `u-${id}`, status: 'defaulted', adminNotes: null, disbursedAt: new Date(), repayments, case: { id: `c-${id}`, status: 'active' }, ...extra });
const paid = { status: 'paid', lateFee: 56 };

describe('a plan leaves default when caught up', () => {
  beforeEach(() => { db.plans = []; db.sent = []; db.audits = []; });

  it('goes back to active, closes the recovery case and tells the customer once', async () => {
    db.plans = [plan('a', [paid, paid, { status: 'upcoming', lateFee: 0 }])];
    expect(await restoreCaughtUpPlans('u-a')).toBe(1);
    expect(plans()[0]).toMatchObject({ status: 'active', case: { status: 'settled' } });
    expect(db.audits).toEqual(['loan_default_cleared']);
    expect(await restoreCaughtUpPlans('u-a')).toBe(0);
    expect(db.sent).toEqual(['loan_default_cleared']);
  });
  it('stays in default while any overdue payment is unpaid, part-paid ones too', async () => {
    db.plans = [plan('a', [paid, { status: 'overdue', lateFee: 56 }]), plan('b', [paid, { status: 'partial', lateFee: 56 }])];
    expect(await restoreCaughtUpPlans()).toBe(0);
    expect(plans().map((p) => p.status)).toEqual(['defaulted', 'defaulted']);
  });
  it('a payment still in its grace days does not keep it in default', async () => {
    db.plans = [plan('a', [paid, { status: 'partial', lateFee: 0 }, { status: 'failed', lateFee: 0 }])];
    expect(await restoreCaughtUpPlans()).toBe(1);
  });
  it("only looks at the customer who paid, or at everyone's in the daily run", async () => {
    db.plans = [plan('a', [paid]), plan('b', [paid])];
    expect(await restoreCaughtUpPlans('u-b')).toBe(1);
    expect(plans().map((p) => p.status)).toEqual(['defaulted', 'active']);
    expect(await restoreCaughtUpPlans()).toBe(1);
  });
});
