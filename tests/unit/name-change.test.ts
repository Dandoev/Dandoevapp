import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = {
  user: null as Record<string, any> | null,
  check: null as { id: string } | null,
  plan: null as { id: string } | null,
  verifiedMeanwhile: false,
  audits: [] as Record<string, any>[],
};

vi.mock('@/lib/prisma', () => {
  const tx = {
    user: {
      findUnique: async () => db.user,
      updateMany: async ({ where, data }: any) => {
        if (db.verifiedMeanwhile && where.ninVerified === false) return { count: 0 };
        Object.assign(db.user!, data);
        return { count: 1 };
      },
    },
    auditLog: { create: async ({ data }: any) => { db.audits.push(data); } },
    notification: { create: async () => ({}) },
    smileIdJob: { findFirst: async () => db.check },
    loan: { findFirst: async () => db.plan },
  };
  return { default: { ...tx, $transaction: async (fn: any) => fn(tx) } };
});
vi.mock('@/lib/queue', () => ({ enqueueNotification: async () => 'job' }));
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { auth: { admin: { updateUserById: async () => ({ error: null }) } } } }));
vi.mock('@/lib/logger', () => ({ default: { info: () => {}, warn: () => {}, error: () => {} } }));

import { changeName, nameSchema } from '@/lib/name-change';
import { completeSignupSchema } from '@/lib/signup-verification';

const rider = { userId: 'u1', firstName: 'Adaeze', lastName: 'Obi', actor: { id: 'u1' } };

beforeEach(() => {
  db.user = { id: 'u1', firstName: 'Ada', lastName: 'Obi', role: 'customer', email: 'a@b.c', ninVerified: false, bvnVerified: false };
  db.check = null;
  db.plan = null;
  db.verifiedMeanwhile = false;
  db.audits = [];
});

describe('correcting a name', () => {
  it('a rider can correct their own name before verification; old and new names are logged', async () => {
    await changeName(rider);
    expect(db.user).toMatchObject({ firstName: 'Adaeze', lastName: 'Obi' });
    expect(db.audits[0]).toMatchObject({ userId: 'u1', action: 'name_changed_by_customer', details: 'Name changed from "Ada Obi" to "Adaeze Obi".' });
  });

  it.each([
    ['NIN verified', () => { db.user!.ninVerified = true; }],
    ['BVN verified', () => { db.user!.bvnVerified = true; }],
    ['selfie check passed', () => { db.check = { id: 'j1' }; }],
    ['plan approved', () => { db.plan = { id: 'l1' }; }],
    ['verified while saving', () => { db.verifiedMeanwhile = true; }],
  ])('a rider is refused: %s', async (_label, set) => {
    set();
    await expect(changeName(rider)).rejects.toMatchObject({ status: 409 });
    expect(db.user!.firstName).toBe('Ada');
    expect(db.audits).toHaveLength(0);
  });

  it('staff can correct a verified name, with the reason logged under their id', async () => {
    db.user!.ninVerified = true;
    await changeName({ ...rider, actor: { id: 'staff1' }, staffReason: 'Misspelt at sign-up' });
    expect(db.user!.firstName).toBe('Adaeze');
    expect(db.audits[0]).toMatchObject({ userId: 'staff1', action: 'name_corrected_by_staff', resourceId: 'u1' });
    expect(db.audits[0].details).toContain('Misspelt at sign-up');
  });

  it('the middle name is optional: kept when not sent, removed when emptied, logged when added', async () => {
    await changeName({ ...rider, middleName: 'Jane' });
    expect(db.user!.middleName).toBe('Jane');
    expect(db.audits[0].details).toBe('Name changed from "Ada Obi" to "Adaeze Jane Obi".');
    await changeName({ ...rider, firstName: 'Ada' });
    expect(db.user!.middleName).toBe('Jane');
    await changeName({ ...rider, firstName: 'Ada', middleName: '' });
    expect(db.user!.middleName).toBeNull();
  });

  it('sign-up: surname and first name are required, the middle name is not', () => {
    const form = { channel: 'phone', phone: '08031234567', code: '123456', password: 'longenough', firstName: 'Ada', lastName: 'Obi' };
    expect(completeSignupSchema.parse(form).middleName).toBeUndefined();
    expect(completeSignupSchema.parse({ ...form, middleName: ' Jane ' }).middleName).toBe('Jane');
    expect(completeSignupSchema.parse({ ...form, middleName: '' }).middleName).toBe('');
    expect(completeSignupSchema.safeParse({ ...form, lastName: '' }).success).toBe(false);
    expect(completeSignupSchema.safeParse({ ...form, firstName: '' }).success).toBe(false);
    expect(completeSignupSchema.safeParse({ ...form, middleName: 'J4ne' }).success).toBe(false);
  });

  it("staff can't rename a staff account here", async () => {
    db.user!.role = 'operations_admin';
    await expect(changeName({ ...rider, actor: { id: 'staff1' }, staffReason: 'Because' })).rejects.toMatchObject({ status: 403 });
  });

  it('accepts Nigerian spellings and tidies spaces; refuses numbers and symbols', () => {
    expect(nameSchema.parse({ firstName: '  Ọlá   Olúwa ', lastName: 'Okon-Eze' })).toEqual({ firstName: 'Ọlá Olúwa'.normalize('NFC'), lastName: 'Okon-Eze' });
    expect(nameSchema.parse({ firstName: 'N’Golo', lastName: "D'Souza" }).firstName).toBe("N'Golo");
    expect(nameSchema.safeParse({ firstName: 'Ada1', lastName: 'Obi' }).success).toBe(false);
    expect(nameSchema.safeParse({ firstName: '<b>', lastName: 'Obi' }).success).toBe(false);
  });
});
