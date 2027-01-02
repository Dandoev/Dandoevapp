import { describe, it, expect, vi, beforeEach } from 'vitest';

const db = vi.hoisted(() => ({ user: {} as any, free: true, dup: false, audits: [] as any[], notices: [] as any[], login: [] as any[], loginError: null as any }));

vi.mock('@/lib/prisma', () => {
  const tx = {
    user: {
      findUnique: async () => ({ ...db.user }),
      findFirst: async () => (db.free ? { id: 'u1' } : null),
      updateMany: async ({ data }: any) => {
        if (db.dup) throw Object.assign(new Error('dup'), { code: 'P2002' });
        Object.assign(db.user, data);
        return { count: 1 };
      },
    },
    auditLog: { create: async ({ data }: any) => { db.audits.push(data); } },
    notification: { create: async ({ data }: any) => { db.notices.push(data); } },
  };
  return { default: { ...tx, $transaction: async (fn: any) => {
    const before = { ...db.user };
    try { return await fn(tx); } catch (e) { db.user = before; throw e; }
  } } };
});
vi.mock('@/lib/redis', () => ({ default: {} }));
vi.mock('@/lib/queue', () => ({ enqueueNotification: async () => 'job' }));
vi.mock('@/lib/supabase', () => ({ supabaseAdmin: { auth: { admin: { updateUserById: async (_id: string, d: any) => { db.login.push(d); return { error: db.loginError }; } } } } }));
vi.mock('@/lib/logger', () => ({ default: { info: () => {}, warn: () => {}, error: () => {} } }));

import { customerDetailsSchema, editCustomerDetails } from '@/lib/customer-details';

const staff = { id: 'staff1' };
const reason = 'Confirmed by phone call';
const home = { address: '12 Allen Avenue', city: 'Ikeja', state: 'Lagos' };

beforeEach(() => {
  db.user = { role: 'customer', firstName: 'Ada', lastName: 'Obi', middleName: null, email: 'ada@b.co', phone: '+2348031234567', isPhoneVerified: true, dateOfBirth: null, address: null, city: null, state: null };
  Object.assign(db, { free: true, dup: false, audits: [], notices: [], login: [], loginError: null });
});

describe('staff editing customer details', () => {
  it('changes the address, logs old and new with the reason, tells the customer, leaves the login alone', async () => {
    await editCustomerDetails('u1', { address: home, reason }, staff);
    expect(db.user).toMatchObject(home);
    expect(db.audits[0]).toMatchObject({ userId: 'staff1', action: 'customer_details_edited', resourceId: 'u1' });
    expect(db.audits[0].details).toBe(`Changed home address from "none" to "12 Allen Avenue, Ikeja, Lagos". Reason: ${reason}`);
    expect(db.notices[0].message).toContain('home address');
    expect(db.login).toHaveLength(0);
  });

  it('a new phone is normalised and can still be used to sign in', async () => {
    await editCustomerDetails('u1', { phone: '0905 555 1234', reason }, staff);
    expect(db.user).toMatchObject({ phone: '+2349055551234', isPhoneVerified: true, email: 'ada@b.co' });
  });

  it("a phone sign-up's login follows the new number, unless Paystack depends on it", async () => {
    db.user.email = '2348031234567@phone.dandoev.app';
    await editCustomerDetails('u1', { phone: '09055551234', reason }, staff);
    expect(db.user.email).toBe('2349055551234@phone.dandoev.app');
    expect(db.login[0].email).toBe('2349055551234@phone.dandoev.app');
    db.free = false;
    await editCustomerDetails('u1', { phone: '09055559999', reason }, staff);
    expect(db.user).toMatchObject({ phone: '+2349055559999', email: '2349055551234@phone.dandoev.app' });
  });

  it('the email is refused once Paystack depends on it', async () => {
    db.free = false;
    await expect(editCustomerDetails('u1', { email: 'new@b.co', reason }, staff)).rejects.toMatchObject({ status: 409 });
    expect(db.user.email).toBe('ada@b.co');
  });

  it('nothing is saved when the login cannot be changed', async () => {
    db.loginError = { message: 'boom' };
    await expect(editCustomerDetails('u1', { email: 'new@b.co', address: home, reason }, staff)).rejects.toMatchObject({ status: 502 });
    expect(db.user).toMatchObject({ email: 'ada@b.co', address: null });
  });

  it('refuses a number already in use, a bad number, under 18s, no change, and staff accounts', async () => {
    db.dup = true;
    await expect(editCustomerDetails('u1', { phone: '09055551234', reason }, staff)).rejects.toMatchObject({ status: 409 });
    db.dup = false;
    await expect(editCustomerDetails('u1', { phone: '123', reason }, staff)).rejects.toMatchObject({ status: 400 });
    await expect(editCustomerDetails('u1', { dateOfBirth: `${new Date().getUTCFullYear() - 10}-01-01`, reason }, staff)).rejects.toMatchObject({ status: 400 });
    await expect(editCustomerDetails('u1', { phone: '08031234567', reason }, staff)).rejects.toMatchObject({ status: 400 });
    db.user.role = 'operations_admin';
    await expect(editCustomerDetails('u1', { address: home, reason }, staff)).rejects.toMatchObject({ status: 403 });
  });

  it('a name change goes through the name rules', async () => {
    await editCustomerDetails('u1', { name: { firstName: 'Adaeze', lastName: 'Obi', middleName: '' }, reason }, staff);
    expect(db.user.firstName).toBe('Adaeze');
    expect(db.audits.map((a) => a.action)).toEqual(['name_corrected_by_staff']);
  });

  it('needs a reason and the whole address', () => {
    expect(customerDetailsSchema.safeParse({ address: home }).success).toBe(false);
    expect(customerDetailsSchema.safeParse({ address: { ...home, state: 'Texas' }, reason }).success).toBe(false);
    expect(customerDetailsSchema.safeParse({ address: home, reason }).success).toBe(true);
  });
});
