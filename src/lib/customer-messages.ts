import { z } from 'zod';
import prisma from './prisma';

/**
 * Messages customers receive that staff can reword in Admin → Loan Settings → Customer messages.
 * Each has a default; a saved version replaces it. Add new ones to MESSAGE_DEFS.
 */
export const MESSAGE_DEFS = [
  {
    key: 'corporate_account',
    label: 'Corporate / business bank account',
    when: 'Sent when a rider connects a corporate or business account, which cannot be used. Also shown on the bank account in the app.',
    title: 'Please use your personal bank account',
    text: "The account you connected is a corporate (business) account, and it can't be used for your application. Please connect your personal bank account, the one your earnings are paid into.",
  },
] as const;

export type MessageKey = (typeof MESSAGE_DEFS)[number]['key'];
export type CustomerMessage = { title: string; text: string };

const configKey = (key: string) => `customer_message:${key}`;
const def = (key: MessageKey) => MESSAGE_DEFS.find((d) => d.key === key)!;

export const customerMessageSchema = z.object({
  key: z.enum(MESSAGE_DEFS.map((d) => d.key) as [MessageKey, ...MessageKey[]]),
  title: z.string().trim().min(3, 'Add a short title').max(80),
  text: z.string().trim().min(10, 'Write the message').max(500),
});

export async function getCustomerMessage(key: MessageKey): Promise<CustomerMessage> {
  const d = def(key);
  const row = await prisma.systemConfig.findUnique({ where: { key: configKey(key) } }).catch(() => null);
  if (row?.value) {
    try {
      const v = JSON.parse(row.value) as Partial<CustomerMessage>;
      if (v.title && v.text) return { title: v.title, text: v.text };
    } catch { /* fall back to the default */ }
  }
  return { title: d.title, text: d.text };
}

/** Every message with its current wording, for the admin. */
export async function listCustomerMessages() {
  return Promise.all(
    MESSAGE_DEFS.map(async (d) => {
      const current = await getCustomerMessage(d.key);
      return { key: d.key, label: d.label, when: d.when, defaultTitle: d.title, defaultText: d.text, ...current, customised: current.title !== d.title || current.text !== d.text };
    })
  );
}

export async function saveCustomerMessage(key: MessageKey, m: CustomerMessage) {
  const d = def(key);
  // Saving the default wording again just removes the custom version.
  if (m.title === d.title && m.text === d.text) {
    await prisma.systemConfig.deleteMany({ where: { key: configKey(key) } });
    return;
  }
  const value = JSON.stringify(m);
  await prisma.systemConfig.upsert({ where: { key: configKey(key) }, create: { key: configKey(key), value }, update: { value } });
}
