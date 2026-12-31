// ============================================================
// BNPL invoices (DEV-INV-000001), issued when staff approve an application.
// Filled in from the application (rider, bike, plan) plus the physical bike staff
// allocated (chassis, battery, charger…). Everything printed, and which fields and
// signature lines were switched on, is frozen in `snapshot`: an invoice never changes.
// The one exception is its date: an invoice is dated the day the rider picked up the bike
// (loan.disbursedAt), read when it is shown. Until then it says the date is still to come.
// The rider gets their copy through a signed link (no login needed in a browser).
// ============================================================
import crypto from 'crypto';
import prisma from './prisma';
import logger from './logger';
import { sendEmail } from './resend';
import { frequencyOf } from './loan-terms';
import type { HandoverRecord } from './handover';
import { getInvoiceSettings, isSafeLogoUrl, INVOICE_FIELDS, type InvoiceField, type InvoiceSettings } from './invoice-settings';

export const formatInvoiceNumber = (n: number) => `DEV-INV-${String(n).padStart(6, '0')}`;

export interface InvoiceSnapshot {
  invoiceNumber: string;
  issuedAt: string;
  approvedBy: string;
  company: Omit<InvoiceSettings['company'], 'logoUrl'> & { logoUrl?: string };
  display: { fields: Record<string, boolean>; signatures: InvoiceSettings['signatures']; footer: string };
  customer: { name: string; phone: string | null; email: string | null; address: string | null };
  bike: { name: string; brand: string; model: string | null; category: string | null; price: number };
  hardware: { bikeSerialNumber: string | null; chassisNumber: string | null; batteryNumber1: string | null; batteryNumber2: string | null; chargerNumber: string | null; imeiNumber?: string | null };
  plan: {
    reference: string; tenureMonths: number; frequency: string; installment: number; numberOfPayments: number | null;
    downPayment: number; insurance: number; processingFee: number; deliveryFee: number; totalRepayable: number;
  };
  notes: string | null;
}

// ---- Signed links for the rider's copy ----

const LINK_DAYS = 7;
function linkSecret(): string {
  const s = process.env.INVOICE_LINK_SECRET || process.env.FIELD_ENCRYPTION_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!s) throw new Error('No secret available to sign invoice links');
  return s;
}
const sign = (id: string, exp: number) => crypto.createHmac('sha256', linkSecret()).update(`invoice:${id}:${exp}`).digest('base64url');

/** A link to view (and print / save as PDF) this invoice, valid for 7 days. */
export function invoiceViewUrl(invoiceId: string, days = LINK_DAYS): string {
  const exp = Math.floor(Date.now() / 1000) + days * 86_400;
  const base = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
  return `${base}/api/invoices/${invoiceId}/view?t=${exp}.${sign(invoiceId, exp)}`;
}

export function verifyInvoiceToken(invoiceId: string, token: string | null): boolean {
  const [expText, sig] = (token ?? '').split('.');
  const exp = Number(expText);
  if (!sig || !Number.isFinite(exp) || exp < Date.now() / 1000) return false;
  const expected = Buffer.from(sign(invoiceId, exp));
  const given = Buffer.from(sig);
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

// ---- Issuing ----

const isPlaceholderEmail = (e: string | null | undefined) => !e || /@phone\.dandoev\./.test(e);

/**
 * Issue the invoice for an approved application (once: returns the existing one if issued).
 * Returns the invoice id.
 */
export async function issueInvoice(loanId: string, staffUserId: string): Promise<string> {
  const existing = await prisma.invoice.findUnique({ where: { loanId }, select: { id: true } });
  if (existing) return existing.id;

  const [loan, staff, settings] = await Promise.all([
    prisma.loan.findUnique({
      where: { id: loanId },
      select: {
        id: true, userId: true, tenure: true, repaymentIntervalDays: true, monthlyRepayment: true, numberOfInstallments: true,
        totalRepayable: true, healthInsuranceFee: true, processingFee: true, deliveryFee: true, downPayment: true, adminNotes: true,
        bikeSerialNumber: true, chassisNumber: true, batteryNumber1: true, batteryNumber2: true, chargerNumber: true, imeiNumber: true,
        user: { select: { firstName: true, lastName: true, phone: true, email: true, address: true, city: true, state: true } },
        bike: { select: { name: true, brand: true, model: true, category: true, price: true } },
      },
    }),
    prisma.user.findUnique({ where: { id: staffUserId }, select: { firstName: true, lastName: true } }),
    getInvoiceSettings(),
  ]);
  if (!loan) throw new Error('Application not found');

  const u = loan.user;
  const snapshotBase = (number: number): InvoiceSnapshot => ({
    invoiceNumber: formatInvoiceNumber(number),
    issuedAt: new Date().toISOString(),
    approvedBy: staff ? `${staff.firstName} ${staff.lastName}`.trim() : 'DandoEv staff',
    company: settings.company,
    display: { fields: settings.fields, signatures: settings.signatures, footer: settings.footer },
    customer: {
      name: `${u.firstName} ${u.lastName}`.trim(),
      phone: u.phone,
      email: isPlaceholderEmail(u.email) ? null : u.email,
      address: [u.address, u.city, u.state].filter(Boolean).join(', ') || null,
    },
    bike: {
      name: loan.bike?.name ?? 'Bike', brand: loan.bike?.brand ?? '', model: loan.bike?.model ?? null,
      category: loan.bike?.category ?? null, price: Number(loan.bike?.price ?? 0),
    },
    hardware: {
      bikeSerialNumber: loan.bikeSerialNumber, chassisNumber: loan.chassisNumber, batteryNumber1: loan.batteryNumber1,
      batteryNumber2: loan.batteryNumber2, chargerNumber: loan.chargerNumber, imeiNumber: loan.imeiNumber,
    },
    plan: {
      reference: loan.id.slice(0, 8).toUpperCase(),
      tenureMonths: loan.tenure,
      frequency: frequencyOf(loan.repaymentIntervalDays).label,
      installment: Number(loan.monthlyRepayment ?? 0),
      numberOfPayments: loan.numberOfInstallments ?? null,
      downPayment: Number(loan.downPayment ?? 0),
      insurance: Number(loan.healthInsuranceFee ?? 0),
      processingFee: Number(loan.processingFee ?? 0),
      deliveryFee: Number(loan.deliveryFee ?? 0),
      totalRepayable: Number(loan.totalRepayable ?? 0),
    },
    notes: loan.adminNotes ?? null,
  });

  // The number comes from the database sequence: create, then write the snapshot with it.
  const invoice = await prisma.$transaction(async (tx) => {
    const created = await tx.invoice.create({ data: { loanId, userId: loan.userId, issuedBy: staffUserId, snapshot: {} } });
    return tx.invoice.update({ where: { id: created.id }, data: { snapshot: snapshotBase(created.number) as object } });
  });
  logger.info({ loanId, invoice: formatInvoiceNumber(invoice.number) }, 'Invoice issued');

  return invoice.id;
}

/**
 * A picked-up plan always has an invoice: plans approved before invoices existed (or whose
 * invoice failed at approval) get theirs now, in the name of the staff member who approved them.
 */
export async function ensurePickupInvoice(loanId: string): Promise<void> {
  const loan = await prisma.loan.findUnique({ where: { id: loanId }, select: { disbursedAt: true, approvedBy: true, invoice: { select: { id: true } } } });
  if (!loan?.disbursedAt || loan.invoice || !loan.approvedBy) return;
  await issueInvoice(loanId, loan.approvedBy);
}

/** The bike was picked up: the invoice now has its date, so email the rider their copy (when switched on). Never throws. */
export async function invoiceAtPickup(loanId: string): Promise<void> {
  try {
    await ensurePickupInvoice(loanId);
    if (!(await getInvoiceSettings()).emailRider) return;
    const invoice = await prisma.invoice.findUnique({
      where: { loanId },
      select: { id: true, snapshot: true, emailedAt: true, voidedAt: true, loan: { select: { disbursedAt: true } } },
    });
    if (!invoice?.loan.disbursedAt || invoice.emailedAt || invoice.voidedAt) return;
    const snap = invoice.snapshot as unknown as InvoiceSnapshot;
    if (!snap.customer.email) return;
    await sendEmail(snap.customer.email, `Your ${snap.bike.name} invoice ${snap.invoiceNumber}`, renderInvoiceHtml(snap, { forEmail: true, pickedUpAt: invoice.loan.disbursedAt }));
    await prisma.invoice.update({ where: { id: invoice.id }, data: { emailedAt: new Date() } });
  } catch (error) {
    logger.warn({ error: (error as Error).message, loanId }, 'Invoice at pickup failed');
  }
}

// ---- Rendering (one template for screen, print and email; every value escaped) ----

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const naira = (n: number) => `₦${n.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
/** Always the day in Nigeria, whatever clock the server runs on. */
const longDate = (d: string | Date) => new Date(d).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', year: 'numeric', month: 'long', day: 'numeric' });

function resolveInvoiceLogoSrc(logoUrl: string | undefined, forEmail?: boolean): string | null {
  const raw = (logoUrl === undefined ? '/logo.png' : logoUrl).trim();
  if (!raw || !isSafeLogoUrl(raw)) return null;
  if (raw.startsWith('/')) {
    if (!forEmail) return raw;
    const base = (process.env.NEXT_PUBLIC_APP_URL || '').replace(/\/+$/, '');
    return base ? `${base}${raw}` : null;
  }
  return raw;
}

const lagosTime = (iso: string) =>
  new Date(iso).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' });

/**
 * The digital signatures, from the bike handover: staff make a one-time QR code (and 6-digit
 * code) for this plan; the rider, signed in to their own DandoEv account, scans it and confirms
 * the bike's numbers. Only the plan's own customer can use the code, so that confirmation is
 * the rider's signature, and making the code is the staff member's.
 */
function digitalSignatures(s: InvoiceSnapshot, r: HandoverRecord | null | undefined) {
  if (!r) return { block: '', rider: null as string | null, staff: null as string | null };
  const riderSigned = r.method !== 'staff';
  const how = r.method === 'qr' ? 'scanning the handover QR code' : 'entering the 6-digit handover code';
  const chassis = s.hardware.chassisNumber ? ` (chassis no. ${esc(s.hardware.chassisNumber)})` : '';
  const tick = '<span style="display:inline-block;width:18px;color:#067647;font-weight:800">&#10003;</span>';
  const lines = [
    riderSigned
      ? `${tick}<strong>Rider:</strong> ${esc(s.customer.name)} confirmed receiving this bike${chassis} in the DandoEv app on ${esc(lagosTime(r.confirmedAt))}, by ${how} while signed in to their own account${r.location ? '. Their location at handover was recorded' : ''}.`
      : `<span style="display:inline-block;width:18px;color:#B54708;font-weight:800">!</span><strong>Rider:</strong> not confirmed in the app. Staff marked the bike as received on ${esc(lagosTime(r.confirmedAt))}, so the rider should sign below.`,
    `${tick}<strong>For DandoEv:</strong> ${esc(r.staffName)} started the handover and issued the rider's one-time code on ${esc(lagosTime(r.codeCreatedAt))}.`,
  ];
  const block = `<div style="margin-top:22px;padding:12px 14px;border-radius:8px;border:1px solid #ABEFC6;background:#ECFDF3;font-size:13px;line-height:1.6">` +
    `<div style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#067647;font-weight:700;margin-bottom:4px">Signed digitally at handover</div>` +
    lines.map((l) => `<div>${l}</div>`).join('') +
    `<div style="margin-top:6px;color:#5B6078;font-size:12px">The code works once, only for this rider's account, and is recorded in DandoEv's audit log with plan ref. ${esc(s.plan.reference)}.</div></div>`;
  return {
    block,
    rider: riderSigned ? `${esc(s.customer.name)}|${esc(lagosTime(r.confirmedAt))}` : null,
    staff: `${esc(r.staffName)}|${esc(lagosTime(r.codeCreatedAt))}`,
  };
}

/** pickedUpAt: the day the rider got the bike, which is the invoice's date (null: not picked up yet). forEmail also makes the plain copy the app turns into a PDF. */
export function renderInvoiceHtml(s: InvoiceSnapshot, opts: { pickedUpAt: Date | string | null; forEmail?: boolean; voided?: { at: string; reason: string }; handover?: HandoverRecord | null }): string {
  const on = (f: InvoiceField) => s.display.fields[f] !== false;
  const row = (f: InvoiceField | null, label: string, value: unknown) =>
    (f && !on(f)) || value === null || value === undefined || value === ''
      ? ''
      : `<tr><td style="padding:7px 0;color:#5B6078;width:48%">${esc(label)}</td><td style="padding:7px 0;color:#1A1D3A;font-weight:600;text-align:right">${esc(value)}</td></tr>`;
  const section = (title: string, rows: string) =>
    rows ? `<h3 style="margin:22px 0 4px;font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#2E3192">${esc(title)}</h3>` +
      `<table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px;border-top:1px solid #E1E3EF">${rows}</table>` : '';

  const c = s.company;
  const logoSrc = resolveInvoiceLogoSrc(c.logoUrl, opts.forEmail);
  const logoHtml = logoSrc
    ? `<div style="margin-bottom:8px"><img src="${esc(logoSrc)}" alt="${esc(c.name || 'Company logo')}" style="max-height:56px;max-width:180px;width:auto;height:auto;display:block;object-fit:contain" /></div>`
    : '';
  const companyLines = [c.address, [c.phone, c.email].filter(Boolean).join(' · '), [c.rcNumber && `RC ${c.rcNumber}`, c.website].filter(Boolean).join(' · ')]
    .filter(Boolean).map((l) => `<div>${esc(l)}</div>`).join('');
  const h = s.hardware;
  const p = s.plan;

  const ownership = on('ownershipClause')
    ? `<div style="margin-top:20px;padding:12px 14px;border-radius:8px;border-left:4px solid #B42318;background:#FDECEA;font-size:13px;line-height:1.55">` +
      `<strong>Ownership.</strong> This ${esc(s.bike.name)}${h.chassisNumber ? ` (chassis no. ${esc(h.chassisNumber)})` : ''} remains the property of ${esc(c.name)} until the total repayable and all charges under plan ${esc(p.reference)} have been paid. ` +
      `The rider may not sell, transfer, pledge or otherwise dispose of it until then.</div>`
    : '';

  const digital = digitalSignatures(s, opts.handover);
  // A signature line for the rider or for DandoEv is filled in when it was signed digitally.
  const signedFor = (l: string) => (/witness/i.test(l) ? null : /dandoev|staff|company/i.test(l) ? digital.staff : /rider|customer/i.test(l) ? digital.rider : null);
  const signatures = s.display.signatures.show && s.display.signatures.lines.length
    ? `<table role="presentation" style="width:100%;margin-top:34px;border-collapse:separate;border-spacing:16px 0"><tr>${s.display.signatures.lines.map((l) => {
        const signed = signedFor(l);
        if (signed) {
          const [who, when] = signed.split('|');
          return `<td style="vertical-align:bottom;font-size:12px;color:#5B6078"><div style="border-bottom:1px solid #1A1D3A;height:42px;display:flex;align-items:flex-end;color:#067647;font-weight:700;font-style:italic">&#10003; Signed digitally</div>` +
            `<div style="margin-top:6px;font-weight:600;color:#1A1D3A">${esc(l)}</div><div style="margin-top:14px">Name: <strong style="color:#1A1D3A">${who}</strong></div><div style="margin-top:10px">Date: <strong style="color:#1A1D3A">${when}</strong></div></td>`;
        }
        return `<td style="vertical-align:bottom;font-size:12px;color:#5B6078"><div style="border-bottom:1px solid #1A1D3A;height:42px"></div>` +
          `<div style="margin-top:6px;font-weight:600;color:#1A1D3A">${esc(l)}</div><div style="margin-top:14px">Name: ____________________</div><div style="margin-top:10px">Date: ____________</div></td>`;
      }).join('')}</tr></table>`
    : '';

  const voided = opts.voided
    ? `<div style="margin-bottom:16px;padding:12px 16px;border-radius:8px;background:#FDECEA;color:#B42318;font-weight:700">VOID: cancelled on ${esc(longDate(opts.voided.at))}. ${esc(opts.voided.reason)}</div>`
    : '';

  const printBar = opts.forEmail ? '' :
    `<div class="no-print" style="max-width:720px;margin:0 auto 12px;text-align:right">` +
    `<button id="share" onclick="shareInvoice()" style="background:#fff;color:#2E3192;border:1px solid #2E3192;border-radius:8px;padding:9px 18px;font-size:14px;font-weight:600;cursor:pointer;margin-right:8px">Share</button>` +
    `<button onclick="window.print()" style="background:#2E3192;color:#fff;border:0;border-radius:8px;padding:10px 18px;font-size:14px;font-weight:600;cursor:pointer">Download / Print PDF</button></div>` +
    // Phones open their share sheet; elsewhere the link is copied. The link stops working after 7 days.
    `<script>function shareInvoice(){var u=location.href,b=document.getElementById('share');if(navigator.share){navigator.share({title:document.title,url:u}).catch(function(){});return}` +
    `function done(){b.textContent='Link copied';setTimeout(function(){b.textContent='Share'},2500)}function ask(){window.prompt('Copy this link to share the invoice',u)}` +
    `if(navigator.clipboard){navigator.clipboard.writeText(u).then(done,ask)}else{ask()}}</script>`;

  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(s.invoiceNumber)}</title>
<style>@media print{.no-print{display:none!important}body{background:#fff!important;padding:0!important}.sheet{border:0!important;box-shadow:none!important}}</style></head>
<body style="margin:0;padding:24px 12px;background:#F7F8FC;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#1A1D3A">
${printBar}
<div class="sheet" style="max-width:720px;margin:0 auto;background:#fff;border:1px solid #E1E3EF;border-radius:12px;padding:32px">
${voided}
<table role="presentation" style="width:100%;border-collapse:collapse"><tr>
<td style="vertical-align:top">${logoHtml}<div style="font-size:24px;font-weight:800;color:#2E3192;letter-spacing:.02em">${esc(c.name)}</div><div style="font-size:12px;color:#5B6078;line-height:1.6;margin-top:4px">${companyLines}</div></td>
<td style="text-align:right;vertical-align:top;font-size:13px;color:#5B6078"><div style="font-size:20px;font-weight:800;color:#1A1D3A">INVOICE</div><strong style="font-size:15px;color:#1A1D3A">${esc(s.invoiceNumber)}</strong><br>${opts.pickedUpAt ? `Date: ${esc(longDate(opts.pickedUpAt))}` : 'Date: the day the bike is picked up'}<br>Plan ref. ${esc(p.reference)}</td>
</tr></table>
<h2 style="margin:22px 0 2px;font-size:17px">Buy Now, Pay Later: bike handover</h2>
${section('Rider', row(null, 'Name', s.customer.name) + row('customerPhone', 'Phone', s.customer.phone) + row('customerEmail', 'Email', s.customer.email) + row('customerAddress', 'Address', s.customer.address))}
${section('Bike', row(null, 'Bike', `${s.bike.brand} ${s.bike.name}`.trim()) + row('bikeModel', 'Model / category', [s.bike.model, s.bike.category].filter(Boolean).join(' · ')) + row('bikePrice', 'Price', naira(s.bike.price)) +
  row('bikeSerialNumber', 'Bike serial number', h.bikeSerialNumber) + row('chassisNumber', 'Chassis / frame number', h.chassisNumber) +
  row('batteryNumber1', 'Battery number', h.batteryNumber1) + row('batteryNumber2', 'Second battery number', h.batteryNumber2) + row('chargerNumber', 'Charger number', h.chargerNumber) + row('imeiNumber', 'Tracker IMEI', h.imeiNumber ?? null))}
${section('Payment plan', row('downPayment', 'Down payment', naira(p.downPayment)) + row('installment', `${p.frequency} payment`, naira(p.installment)) +
  row('numberOfPayments', 'Number of payments', p.numberOfPayments) + row('tenure', 'Plan length', `${p.tenureMonths} months`) +
  row('insurance', 'Comprehensive insurance (health & personal accident)', naira(p.insurance)) + row('processingFee', 'Processing fee', naira(p.processingFee)) +
  (p.deliveryFee > 0 ? row('deliveryFee', 'Delivery fee', naira(p.deliveryFee)) : '') +
  row('totalRepayable', 'Total repayable', naira(p.totalRepayable)))}
${on('firstPaymentNote') ? `<p style="margin:10px 0 0;font-size:13px;color:#1A1D3A"><strong>First payment is due on the day you receive your bike</strong>, then ${esc(p.frequency.toLowerCase())} until the plan is paid.</p>` : ''}
${on('notes') && s.notes ? `<p style="margin:14px 0 0;font-size:13px;color:#5B6078"><strong>Notes:</strong> ${esc(s.notes)}</p>` : ''}
${ownership}
${digital.block}
${signatures}
<p style="margin-top:26px;font-size:12px;color:#5B6078;line-height:1.5">${on('approvedBy') ? `Approved by ${esc(s.approvedBy)}. ` : ''}${esc(s.display.footer)}</p>
</div></body></html>`;
}

export { INVOICE_FIELDS };
