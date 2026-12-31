import { describe, it, expect, vi, beforeAll } from 'vitest';

vi.mock('@/lib/prisma', () => ({ default: {} }));
vi.mock('@/lib/resend', () => ({ sendEmail: async () => {} }));
vi.mock('@/lib/logger', () => ({ default: { info: () => {}, warn: () => {}, error: () => {}, child: () => ({ info: () => {} }) } }));

import { formatInvoiceNumber, renderInvoiceHtml, invoiceViewUrl, verifyInvoiceToken, type InvoiceSnapshot } from '@/lib/invoices';
import { DEFAULT_INVOICE_SETTINGS, invoiceSettingsSchema, isSafeLogoUrl } from '@/lib/invoice-settings';

beforeAll(() => { process.env.INVOICE_LINK_SECRET = 'test-secret'; process.env.NEXT_PUBLIC_APP_URL = 'https://app.test'; });

const snap = (over: Partial<InvoiceSnapshot['display']> = {}): InvoiceSnapshot => ({
  invoiceNumber: 'DEV-INV-000007',
  issuedAt: '2026-12-07T10:00:00.000Z',
  approvedBy: 'Ada Admin',
  company: { ...DEFAULT_INVOICE_SETTINGS.company, address: '12 Adeola St, Lagos', rcNumber: '1234567' },
  display: { fields: DEFAULT_INVOICE_SETTINGS.fields, signatures: DEFAULT_INVOICE_SETTINGS.signatures, footer: 'Thanks', ...over },
  customer: { name: 'Solomon Dunu', phone: '+2348031234567', email: null, address: 'Festac, Lagos' },
  bike: { name: 'X6', brand: 'DandoEv', model: 'X6/2027', category: 'Commuter', price: 1_500_000 },
  hardware: { bikeSerialNumber: null, chassisNumber: 'CH-001', batteryNumber1: 'BAT-1', batteryNumber2: null, chargerNumber: 'CHG-9' },
  plan: { reference: 'D357407A', tenureMonths: 18, frequency: 'Weekly', installment: 34_546, numberOfPayments: 77, downPayment: 0, insurance: 150_000, processingFee: 20_000, deliveryFee: 0, totalRepayable: 2_660_000 },
  notes: null,
});

/** 00:30 on 13 December in Nigeria; still 12 December in UTC. */
const PICKUP = '2026-12-12T23:30:00.000Z';

describe('BNPL invoice', () => {
  it('is dated the day the bike was picked up (Nigerian time), not the day it was approved', () => {
    const html = renderInvoiceHtml(snap(), { pickedUpAt: PICKUP });
    expect(html).toContain('Date: 13 December 2026');
    expect(html).not.toContain('7 December 2026');
    expect(renderInvoiceHtml(snap(), { pickedUpAt: null })).toContain('Date: the day the bike is picked up');
  });

  it('has share and download buttons on screen, but not in the PDF copy', () => {
    expect(renderInvoiceHtml(snap(), { pickedUpAt: PICKUP })).toContain('shareInvoice()');
    const pdf = renderInvoiceHtml(snap(), { pickedUpAt: PICKUP, forEmail: true });
    expect(pdf).not.toContain('<script');
    expect(pdf).not.toContain('<button');
  });

  it('numbers invoices DEV-INV-000001', () => {
    expect(formatInvoiceNumber(1)).toBe('DEV-INV-000001');
    expect(formatInvoiceNumber(1234)).toBe('DEV-INV-001234');
  });

  it('prints the rider, bike, plan and the hardware staff entered, with signature lines', () => {
    const html = renderInvoiceHtml(snap(), { pickedUpAt: PICKUP });
    for (const text of ['DEV-INV-000007', 'Solomon Dunu', 'DandoEv X6', 'CH-001', 'BAT-1', 'CHG-9', 'Weekly payment', '₦34,546.00', 'RC 1234567', 'Rider', 'For DandoEv (authorised staff)', 'Witness']) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain('Second battery number'); // none entered
  });

  it('hides the fields the admin switched off', () => {
    const html = renderInvoiceHtml(snap({ fields: { ...DEFAULT_INVOICE_SETTINGS.fields, chargerNumber: false, insurance: false, customerPhone: false } }), { pickedUpAt: PICKUP });
    expect(html).not.toContain('CHG-9');
    expect(html).not.toContain('Comprehensive insurance');
    expect(html).not.toContain('+2348031234567');
    expect(html).toContain('CH-001');
  });

  it('leaves out the signature lines when switched off', () => {
    const html = renderInvoiceHtml(snap({ signatures: { show: false, lines: ['Rider'] } }), { pickedUpAt: PICKUP });
    expect(html).not.toContain('Name: ____');
  });

  it('escapes what it prints', () => {
    const s = snap();
    s.customer.name = '<script>x</script>';
    expect(renderInvoiceHtml(s, { pickedUpAt: PICKUP })).not.toContain('<script>x</script>');
  });

  it('signs view links: valid for this invoice only, and not after expiry', () => {
    const id = '11111111-1111-1111-1111-111111111111';
    const token = new URL(invoiceViewUrl(id)).searchParams.get('t');
    expect(verifyInvoiceToken(id, token)).toBe(true);
    expect(verifyInvoiceToken('22222222-2222-2222-2222-222222222222', token)).toBe(false);
    expect(verifyInvoiceToken(id, token!.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')))).toBe(false);
    const expired = `${Math.floor(Date.now() / 1000) - 10}.${token!.split('.')[1]}`;
    expect(verifyInvoiceToken(id, expired)).toBe(false);
  });

  it('renders the default company logo on the invoice and resolves it to an absolute URL in emails', () => {
    const html = renderInvoiceHtml(snap(), { pickedUpAt: PICKUP });
    expect(html).toContain('<img src="/logo.png"');

    const emailHtml = renderInvoiceHtml(snap(), { forEmail: true, pickedUpAt: PICKUP });
    expect(emailHtml).toContain('<img src="https://app.test/logo.png"');
  });

  it('renders a custom logo, omits it when cleared, and blocks unsafe logo URLs', () => {
    const custom = snap();
    custom.company = { ...custom.company, logoUrl: 'https://cdn.example.com/custom-logo.png' };
    expect(renderInvoiceHtml(custom, { pickedUpAt: PICKUP })).toContain('<img src="https://cdn.example.com/custom-logo.png"');

    const removed = snap();
    removed.company = { ...removed.company, logoUrl: '' };
    expect(renderInvoiceHtml(removed, { pickedUpAt: PICKUP })).not.toContain('<img ');

    const unsafe = snap();
    unsafe.company = { ...unsafe.company, logoUrl: 'javascript:alert(1)' };
    expect(renderInvoiceHtml(unsafe, { pickedUpAt: PICKUP })).not.toContain('<img ');

    const legacy = snap();
    delete legacy.company.logoUrl;
    expect(renderInvoiceHtml(legacy, { pickedUpAt: PICKUP })).toContain('<img src="/logo.png"');
  });

  it('validates logoUrl in invoiceSettingsSchema and defaults omitted logoUrl to /logo.png', () => {
    expect(isSafeLogoUrl('/logo.png')).toBe(true);
    expect(isSafeLogoUrl('https://cdn.example.com/logo.webp')).toBe(true);
    expect(isSafeLogoUrl('data:image/png;base64,iVBORw0KGgo=')).toBe(true);
    expect(isSafeLogoUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBe(false);
    expect(isSafeLogoUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeLogoUrl('//evil.example/logo.png')).toBe(false);

    const parsed = invoiceSettingsSchema.parse({
      ...DEFAULT_INVOICE_SETTINGS,
      company: { name: 'DandoEv Limited', address: '', phone: '', email: '', rcNumber: '', website: 'dandoev.com' },
    });
    expect(parsed.company.logoUrl).toBe('/logo.png');

    const rejected = invoiceSettingsSchema.safeParse({
      ...DEFAULT_INVOICE_SETTINGS,
      company: { ...DEFAULT_INVOICE_SETTINGS.company, logoUrl: 'javascript:alert(1)' },
    });
    expect(rejected.success).toBe(false);
  });
});
