// ============================================================
// Invoice settings (Admin → Loan Settings → Invoice): the company details printed at
// the top, which fields appear, and the signature lines. Stored as one JSON value in
// system_configs. Each invoice freezes the settings it was issued with.
// ============================================================
import { z } from 'zod';
import prisma from './prisma';

const KEY = 'invoice_settings';

/** Every field that can be shown or hidden, with the label used in the admin. */
export const INVOICE_FIELDS = {
  customerPhone: 'Rider phone',
  customerEmail: 'Rider email',
  customerAddress: 'Rider address',
  bikeModel: 'Bike model / category',
  bikePrice: 'Bike price',
  bikeSerialNumber: 'Bike serial number',
  chassisNumber: 'Chassis / frame number',
  batteryNumber1: 'Battery number',
  batteryNumber2: 'Second battery (when there is one)',
  chargerNumber: 'Charger number',
  imeiNumber: 'Tracker IMEI (when recorded)',
  downPayment: 'Down payment (₦0)',
  installment: 'Weekly payment',
  numberOfPayments: 'Number of payments',
  tenure: 'Plan length (months)',
  insurance: 'Comprehensive insurance',
  processingFee: 'Processing fee',
  deliveryFee: 'Delivery fee',
  totalRepayable: 'Total repayable',
  firstPaymentNote: '"First payment on the day you receive the bike"',
  ownershipClause: 'Ownership clause (bike remains company property until paid)',
  approvedBy: 'Approved by (staff name)',
  notes: 'Dispatch notes',
} as const;
export type InvoiceField = keyof typeof INVOICE_FIELDS;

/** Only allow relative paths (/...), http(s) URLs, raster data URIs, or empty string (hidden). */
export function isSafeLogoUrl(value: string): boolean {
  if (value === '') return true;
  if (/^\/(?!\/)/.test(value)) return true;
  if (/^https?:\/\//i.test(value)) return true;
  return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(value);
}

const companySchema = z.object({
  name: z.string().trim().max(120),
  address: z.string().trim().max(300),
  phone: z.string().trim().max(60),
  email: z.string().trim().max(120),
  rcNumber: z.string().trim().max(40),
  website: z.string().trim().max(120),
  logoUrl: z
    .string()
    .trim()
    .max(1_000_000)
    .refine(isSafeLogoUrl, 'Logo must be a valid image URL or uploaded image.')
    .optional()
    .default('/logo.png'),
});

export const invoiceSettingsSchema = z.object({
  company: companySchema,
  fields: z.record(z.string(), z.boolean()),
  signatures: z.object({
    show: z.boolean(),
    lines: z.array(z.string().trim().min(1).max(60)).max(6),
  }),
  footer: z.string().trim().max(600),
  /** Also email the rider their copy (needs the Resend key and a real email on their account). */
  emailRider: z.boolean(),
});
export type InvoiceSettings = z.infer<typeof invoiceSettingsSchema>;

export const DEFAULT_INVOICE_SETTINGS: InvoiceSettings = {
  company: { name: 'DandoEv Limited', address: '', phone: '', email: '', rcNumber: '', website: 'dandoev.com', logoUrl: '/logo.png' },
  fields: Object.fromEntries(Object.keys(INVOICE_FIELDS).map((k) => [k, k !== 'customerEmail' && k !== 'notes'])),
  signatures: { show: true, lines: ['Rider', 'For DandoEv (authorised staff)', 'Witness'] },
  footer: 'Keep this invoice with your bike papers. Quote the invoice number when you contact DandoEv.',
  emailRider: false,
};

/** Saved settings over the defaults (new fields default to shown). */
export async function getInvoiceSettings(): Promise<InvoiceSettings> {
  try {
    const row = await prisma.systemConfig.findUnique({ where: { key: KEY } });
    if (!row?.value) return DEFAULT_INVOICE_SETTINGS;
    const parsed = invoiceSettingsSchema.partial().safeParse(JSON.parse(row.value));
    if (!parsed.success) return DEFAULT_INVOICE_SETTINGS;
    const s = parsed.data;
    return {
      company: { ...DEFAULT_INVOICE_SETTINGS.company, ...(s.company ?? {}) },
      fields: { ...DEFAULT_INVOICE_SETTINGS.fields, ...(s.fields ?? {}) },
      signatures: s.signatures ?? DEFAULT_INVOICE_SETTINGS.signatures,
      footer: s.footer ?? DEFAULT_INVOICE_SETTINGS.footer,
      emailRider: s.emailRider ?? DEFAULT_INVOICE_SETTINGS.emailRider,
    };
  } catch {
    return DEFAULT_INVOICE_SETTINGS;
  }
}

export async function saveInvoiceSettings(input: InvoiceSettings): Promise<InvoiceSettings> {
  const clean: InvoiceSettings = {
    ...input,
    fields: Object.fromEntries(Object.keys(INVOICE_FIELDS).map((k) => [k, !!input.fields[k]])),
  };
  await prisma.systemConfig.upsert({
    where: { key: KEY },
    create: { key: KEY, value: JSON.stringify(clean) },
    update: { value: JSON.stringify(clean) },
  });
  return clean;
}
