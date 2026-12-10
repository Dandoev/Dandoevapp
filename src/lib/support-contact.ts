import { z } from 'zod';
import prisma from './prisma';

/** How customers reach support, set by staff in Admin → Loan Settings. Shown in the app's Profile. */
export type SupportContact = { phone: string; whatsapp: string; email: string; hours: string };

const KEY = 'support_contact';
const EMPTY: SupportContact = { phone: '', whatsapp: '', email: '', hours: '' };

const phone = z.string().trim().max(20).refine((v) => v === '' || /^\+?[0-9 ]{7,19}$/.test(v), 'Use digits only, e.g. 0803 000 0000 or +234 803 000 0000');
export const supportContactSchema = z.object({
  phone,
  whatsapp: phone,
  email: z.string().trim().max(120).refine((v) => v === '' || z.string().email().safeParse(v).success, 'Enter a valid email address'),
  hours: z.string().trim().max(120),
});

export async function getSupportContact(): Promise<SupportContact> {
  const row = await prisma.systemConfig.findUnique({ where: { key: KEY } }).catch(() => null);
  if (!row) return EMPTY;
  try {
    const v = JSON.parse(row.value) as Partial<SupportContact>;
    return { phone: v.phone ?? '', whatsapp: v.whatsapp ?? '', email: v.email ?? '', hours: v.hours ?? '' };
  } catch {
    return EMPTY;
  }
}

export async function saveSupportContact(c: SupportContact) {
  const value = JSON.stringify(c);
  await prisma.systemConfig.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
}
