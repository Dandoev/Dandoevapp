// ============================================================
// Sales receipts
//   full_payment       — customer paid outright; no ownership clause
//   bnpl_sale          — paying in instalments; the bike remains DandoEv's property
//   ownership_transfer — BNPL fully paid; ownership passes to the customer
// Everything printed is frozen into `snapshot` at issue time, so a receipt never
// changes after it is issued (it can only be voided with a reason).
// ============================================================
import { bikeSpecs } from './bike-specs';
import prisma from './prisma';
import logger from './logger';
import { sendEmail } from './resend';
import { getKycProgress } from './kyc-levels';
import { enqueueNotification } from './queue';
import { startRepayments, notifyPlanStarted, PLAN_START_TX } from './plan-start';
import type { Prisma, ReceiptType } from '@prisma/client';

export const COMPANY_NAME = 'DandoEv Limited';

/**
 * Receipt emails are switched off for now: receipts are issued, stored and viewable in
 * the customer's account and the admin dashboard. Set to true to email each receipt
 * (needs the Resend API key in Admin → Integrations).
 */
export const RECEIPT_EMAILS_ENABLED = false;

export const formatReceiptNumber = (n: number) => `DEV-RCP-${String(n).padStart(6, '0')}`;

/** Parse "DEV-RCP-000123", "RCP-123" or "123" back to a receipt number. */
export function parseReceiptNumber(q: string): number | null {
  const m = q.trim().match(/^(?:DEV-)?(?:RCP-)?0*(\d{1,9})$/i);
  return m ? parseInt(m[1], 10) : null;
}

const money = (n: number) => Math.round(n * 100) / 100;

/** What a BNPL customer has paid so far and what is left. */
export async function loanPaymentPosition(loanId: string, tx: Prisma.TransactionClient | typeof prisma = prisma) {
  const loan = await tx.loan.findUnique({
    where: { id: loanId },
    select: {
      totalRepayable: true,
      repayments: { select: { amount: true, amountPaid: true, lateFee: true, status: true, dueDate: true }, orderBy: { dueDate: 'asc' } },
      transactions: { where: { status: 'success', repaymentId: null }, select: { amount: true } },
    },
  });
  if (!loan) throw new Error('Loan not found');

  const repaid = loan.repayments.reduce((s, r) => s + Number(r.amountPaid), 0);
  const upfront = loan.transactions.reduce((s, t) => s + Number(t.amount), 0); // e.g. down payment
  const paid = money(repaid + upfront);
  const totalRepayable = Number(loan.totalRepayable);
  const balance = money(Math.max(0, totalRepayable - paid));
  const unpaid = loan.repayments.filter((r) => r.status !== 'paid');
  return {
    paid,
    totalRepayable,
    balance,
    installmentsTotal: loan.repayments.length,
    installmentsPaid: loan.repayments.length - unpaid.length,
    nextDueDate: unpaid[0]?.dueDate?.toISOString() ?? null,
    nextDueAmount: unpaid[0] ? money(Number(unpaid[0].amount) + Number(unpaid[0].lateFee) - Number(unpaid[0].amountPaid)) : null,
    fullyPaid: balance <= 1 && unpaid.length === 0, // ₦1 tolerance for rounding
  };
}

export interface ReceiptSnapshot {
  receiptNumber: string;
  type: ReceiptType;
  issuedAt: string;
  issuedBy: string;
  company: string;
  customer: { name: string; email: string; phone: string | null; address: string | null };
  bike: {
    name: string;
    brand: string;
    model: string | null;
    category: string | null;
    color: string | null;
    chassisNumber: string;
    motorNumber: string | null;
    batterySerial: string | null;
    motorPowerW: number | null;
    batteryCapacityWh: number | null;
    rangeKm: number | null;
    topSpeedKmh: number | null;
    warranty: string | null;
  };
  payment: { method: string; reference: string | null; amountPaid: number; totalPrice: number; currency: 'NGN' };
  bnpl: null | {
    loanId: string;
    tenureMonths: number;
    totalRepayable: number;
    paidToDate: number;
    balance: number;
    installmentsPaid: number;
    installmentsTotal: number;
    nextDueDate: string | null;
    nextDueAmount: number | null;
  };
  ownershipStatement: string | null;
}

export function ownershipStatement(type: ReceiptType, bikeName: string, chassis: string, customerName: string, loanRef?: string): string | null {
  if (type === 'bnpl_sale') {
    return `This ${bikeName} (chassis no. ${chassis}) remains the property of ${COMPANY_NAME} until the full purchase price and all charges under BNPL agreement ${loanRef ?? ''} have been paid. ` +
      `The customer holds the bike under the terms of that agreement and may not sell, transfer, pledge or otherwise dispose of it until ownership passes.`;
  }
  if (type === 'ownership_transfer') {
    return `All payments under BNPL agreement ${loanRef ?? ''} have been received. Ownership of this ${bikeName} (chassis no. ${chassis}) has passed from ${COMPANY_NAME} to ${customerName}.`;
  }
  return null;
}

// ---- Rendering (one HTML template for email and print; every value escaped) ----

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const naira = (n: number) => `₦${n.toLocaleString('en-NG', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const date = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-NG', { year: 'numeric', month: 'long', day: 'numeric' }) : '—');

const TITLES: Record<ReceiptType, string> = {
  full_payment: 'Sales Receipt — Paid in Full',
  bnpl_sale: 'Sales Receipt — Buy Now, Pay Later',
  ownership_transfer: 'Receipt — Final Payment & Transfer of Ownership',
};

export function renderReceiptHtml(s: ReceiptSnapshot, opts: { voided?: { at: string; reason: string } } = {}): string {
  const row = (label: string, value: unknown) =>
    value === null || value === undefined || value === ''
      ? ''
      : `<tr><td style="padding:6px 0;color:#5B6078;width:45%">${esc(label)}</td><td style="padding:6px 0;color:#1A1D3A;font-weight:600">${esc(value)}</td></tr>`;
  const section = (title: string, rows: string) =>
    `<h3 style="margin:22px 0 6px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#2E3192">${esc(title)}</h3>` +
    `<table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px">${rows}</table>`;

  const b = s.bike;
  const specs = [
    b.motorPowerW && `${b.motorPowerW} W motor`,
    b.batteryCapacityWh && `${b.batteryCapacityWh} Wh battery`,
    b.rangeKm && `${b.rangeKm} km range`,
    b.topSpeedKmh && `${b.topSpeedKmh} km/h top speed`,
  ].filter(Boolean).join(' · ');

  const ownership = s.ownershipStatement
    ? `<div style="margin-top:22px;padding:14px 16px;border-radius:8px;border-left:4px solid ${s.type === 'bnpl_sale' ? '#B42318' : '#0E8A5F'};background:${s.type === 'bnpl_sale' ? '#FDECEA' : '#E3F5EE'};font-size:14px;line-height:1.55;color:#1A1D3A">` +
      `<strong>${s.type === 'bnpl_sale' ? 'Ownership' : 'Transfer of ownership'}</strong><br>${esc(s.ownershipStatement)}</div>`
    : '';

  const voided = opts.voided
    ? `<div style="margin-bottom:16px;padding:12px 16px;border-radius:8px;background:#FDECEA;color:#B42318;font-weight:700">VOID — cancelled on ${esc(date(opts.voided.at))}: ${esc(opts.voided.reason)}</div>`
    : '';

  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(s.receiptNumber)}</title></head>
<body style="margin:0;padding:24px 12px;background:#F7F8FC;font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#1A1D3A">
<div style="max-width:640px;margin:0 auto;background:#fff;border:1px solid #E1E3EF;border-radius:12px;padding:28px">
${voided}
<table role="presentation" style="width:100%;border-collapse:collapse"><tr>
<td><div style="font-size:22px;font-weight:800;color:#2E3192">DandoEv</div><div style="font-size:12px;color:#5B6078">${esc(s.company)}</div></td>
<td style="text-align:right;font-size:13px;color:#5B6078">Receipt no.<br><strong style="font-size:15px;color:#1A1D3A">${esc(s.receiptNumber)}</strong><br>${esc(date(s.issuedAt))}</td>
</tr></table>
<h2 style="margin:20px 0 4px;font-size:18px">${esc(TITLES[s.type])}</h2>
${section('Customer', row('Name', s.customer.name) + row('Email', s.customer.email) + row('Phone', s.customer.phone) + row('Address', s.customer.address))}
${section('Bike', row('Bike', `${b.brand} ${b.name}${b.model ? ` (${b.model})` : ''}`) + row('Category', b.category) + row('Colour', b.color) +
  row('Chassis number', b.chassisNumber) + row('Motor number', b.motorNumber) + row('Battery serial', b.batterySerial) +
  row('Specification', specs) + row('Warranty', b.warranty))}
${section('Payment', row('Bike price', naira(s.payment.totalPrice)) + row(s.type === 'full_payment' ? 'Amount paid' : 'Paid to date', naira(s.payment.amountPaid)) +
  row('Payment method', s.payment.method) + row('Payment reference', s.payment.reference))}
${s.bnpl ? section('Buy Now, Pay Later', row('Agreement', s.bnpl.loanId) + row('Tenure', `${s.bnpl.tenureMonths} months`) +
  row('Total repayable', naira(s.bnpl.totalRepayable)) + row('Paid to date', naira(s.bnpl.paidToDate)) + row('Balance remaining', naira(s.bnpl.balance)) +
  row('Instalments paid', `${s.bnpl.installmentsPaid} of ${s.bnpl.installmentsTotal}`) +
  (s.bnpl.nextDueDate ? row('Next payment', `${s.bnpl.nextDueAmount != null ? naira(s.bnpl.nextDueAmount) : ''} on ${date(s.bnpl.nextDueDate)}`) : '')) : ''}
${ownership}
<p style="margin-top:24px;font-size:12px;color:#5B6078;line-height:1.5">Issued by ${esc(s.issuedBy)} on behalf of ${esc(s.company)}. Keep this receipt for your records. Questions? Reply to this email or contact DandoEv support and quote ${esc(s.receiptNumber)}.</p>
</div></body></html>`;
}

// ---- Issuing ----

export class ReceiptError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
  }
}

/**
 * Issue a receipt and allocate the bike unit to the customer, then email it.
 * Returns the receipt id. Throws ReceiptError with a message for the admin.
 */
export async function issueReceipt(input: {
  type: ReceiptType;
  bikeUnitId: string;
  orderId?: string | null;
  loanId?: string | null;
  paymentReference?: string | null;
  admin: { id: string; name: string };
}): Promise<string> {
  // A BNPL bike is only handed over to a verified rider who has completed full KYC.
  if (input.type === 'bnpl_sale' && input.loanId) {
    const loan = await prisma.loan.findUnique({ where: { id: input.loanId }, select: { userId: true } });
    if (loan) {
      const progress = await getKycProgress(loan.userId);
      if (!progress.riderVerified) throw new ReceiptError('The customer’s rider verification is not approved yet', 412);
      if (!progress.kycVerified) {
        throw new ReceiptError('The customer has not completed full KYC verification (selfie, NIN, BVN, and proof of address) yet.', 412);
      }
      const { assertDirectDebitForHandover, DirectDebitError } = await import('./direct-debit');
      try {
        await assertDirectDebitForHandover(loan.userId, 'staff');
      } catch (e) {
        if (e instanceof DirectDebitError) throw new ReceiptError(e.message, e.status);
        throw e;
      }
    }
  }

  let handedOver = false; // set when the order moves to "shipped"
  let planStarted: Awaited<ReturnType<typeof startRepayments>> = null;
  const receiptId = await prisma.$transaction(async (tx) => {
    const unit = await tx.bikeUnit.findUnique({ where: { id: input.bikeUnitId }, include: { bike: true } });
    if (!unit) throw new ReceiptError('Bike unit not found', 404);

    const order = input.orderId
      ? await tx.order.findUnique({ where: { id: input.orderId }, include: { receipts: { where: { status: 'issued' }, select: { id: true } } } })
      : null;
    const loan = input.loanId
      ? await tx.loan.findUnique({ where: { id: input.loanId }, include: { receipts: { where: { status: 'issued' }, select: { id: true, type: true, bikeUnitId: true } } } })
      : null;
    if (input.orderId && !order) throw new ReceiptError('Order not found', 404);
    if (input.loanId && !loan) throw new ReceiptError('BNPL agreement not found', 404);

    const userId = order?.userId ?? loan?.userId;
    if (!userId) throw new ReceiptError('A receipt must be linked to an order or a BNPL agreement');
    if (order && loan && order.userId !== loan.userId) throw new ReceiptError('The order and agreement belong to different customers');

    // The unit must be the right model and free — except for the ownership transfer, which reuses the BNPL bike.
    if (input.type === 'ownership_transfer') {
      const sale = loan?.receipts.find((r) => r.type === 'bnpl_sale');
      if (!sale) throw new ReceiptError('Issue the BNPL sale receipt before transferring ownership');
      if (sale.bikeUnitId !== unit.id) throw new ReceiptError('Use the same bike that was sold under this agreement');
      if (loan?.receipts.some((r) => r.type === 'ownership_transfer')) throw new ReceiptError('Ownership has already been transferred for this agreement', 409);
    } else {
      if (unit.status !== 'in_stock') throw new ReceiptError(`Chassis ${unit.chassisNumber} is ${unit.status.replace('_', ' ')}, not in stock`, 409);
      const expectedBikeId = order?.bikeId ?? loan?.bikeId;
      if (expectedBikeId && unit.bikeId !== expectedBikeId) throw new ReceiptError(`Chassis ${unit.chassisNumber} is a ${unit.bike.name}, not the bike that was ordered`);
    }

    const user = await tx.user.findUniqueOrThrow({
      where: { id: userId },
      select: { firstName: true, lastName: true, email: true, phone: true, address: true, city: true, state: true },
    });
    const customerName = `${user.firstName} ${user.lastName}`.trim();

    // ---- Amounts ----
    let amountPaid: number;
    let totalPrice: number;
    let balance = 0;
    let bnpl: ReceiptSnapshot['bnpl'] = null;
    let method: string;

    if (input.type === 'full_payment') {
      if (!order) throw new ReceiptError('Choose the paid order this receipt is for');
      if (order.paymentMethod === 'bnpl') throw new ReceiptError('This order is on BNPL — issue a BNPL sale receipt instead');
      if (order.status === 'pending' || order.status === 'cancelled') throw new ReceiptError('This order has not been paid yet', 409);
      if (order.receipts.length >= order.quantity) throw new ReceiptError('Every bike on this order already has a receipt', 409);
      amountPaid = Number(order.unitPrice);
      totalPrice = Number(order.unitPrice);
      method = order.paymentMethod.replace('_', ' ');
    } else {
      if (!loan) throw new ReceiptError('Choose the BNPL agreement this receipt is for');
      if (input.type === 'bnpl_sale') {
        if (!['approved', 'active'].includes(loan.status)) throw new ReceiptError(`This agreement is ${loan.status.replace('_', ' ')}; it must be approved first`, 409);
        if (loan.receipts.some((r) => r.type === 'bnpl_sale')) throw new ReceiptError('A BNPL sale receipt already exists for this agreement', 409);
      }
      const position = await loanPaymentPosition(loan.id, tx);
      if (input.type === 'ownership_transfer' && !position.fullyPaid) {
        throw new ReceiptError(`This agreement still has ₦${position.balance.toLocaleString()} outstanding`, 409);
      }
      amountPaid = position.paid;
      totalPrice = position.totalRepayable;
      balance = position.balance;
      method = 'Buy Now, Pay Later';
      bnpl = {
        loanId: loan.id,
        tenureMonths: loan.tenure,
        totalRepayable: position.totalRepayable,
        paidToDate: position.paid,
        balance: position.balance,
        installmentsPaid: position.installmentsPaid,
        installmentsTotal: position.installmentsTotal,
        nextDueDate: position.nextDueDate,
        nextDueAmount: position.nextDueAmount,
      };
    }

    const created = await tx.receipt.create({
      data: {
        type: input.type,
        userId,
        bikeUnitId: unit.id,
        orderId: order?.id ?? null,
        loanId: loan?.id ?? null,
        amountPaid,
        totalPrice,
        balanceRemaining: balance,
        paymentReference: input.paymentReference || null,
        issuedBy: input.admin.id,
        snapshot: {}, // filled below once the receipt number exists
      },
    });

    const snapshot: ReceiptSnapshot = {
      receiptNumber: formatReceiptNumber(created.number),
      type: input.type,
      issuedAt: created.issuedAt.toISOString(),
      issuedBy: input.admin.name,
      company: COMPANY_NAME,
      customer: {
        name: customerName,
        email: user.email,
        phone: user.phone,
        address: [user.address, user.city, user.state].filter(Boolean).join(', ') || null,
      },
      bike: {
        name: unit.bike.name,
        brand: unit.bike.brand,
        model: unit.bike.model,
        category: unit.bike.category,
        color: unit.color,
        chassisNumber: unit.chassisNumber,
        motorNumber: unit.motorNumber,
        batterySerial: unit.batterySerial,
        motorPowerW: unit.bike.motorPower,
        batteryCapacityWh: bikeSpecs(unit.bike).batteryWh,
        rangeKm: unit.bike.rangeKm,
        topSpeedKmh: unit.bike.topSpeed,
        warranty: unit.bike.warranty,
      },
      payment: { method, reference: input.paymentReference || null, amountPaid, totalPrice, currency: 'NGN' },
      bnpl,
      ownershipStatement: ownershipStatement(input.type, unit.bike.name, unit.chassisNumber, customerName, loan?.id),
    };

    await tx.receipt.update({ where: { id: created.id }, data: { snapshot: snapshot as unknown as Prisma.InputJsonValue } });

    if (input.type !== 'ownership_transfer') {
      await tx.bikeUnit.update({ where: { id: unit.id }, data: { status: 'allocated' } });
      // Handover: the order moves to "shipped" so the customer can confirm delivery.
      if (order && ['confirmed', 'processing'].includes(order.status)) {
        await tx.order.update({ where: { id: order.id }, data: { status: 'shipped' } });
        handedOver = true;
      }
      // A plan bike handed over in person (no home delivery to wait for): the customer has it
      // now, so their repayments start today. Home deliveries start when they confirm delivery.
      const inPerson = !order || (order as { deliveryType?: string }).deliveryType === 'pickup';
      if (input.type === 'bnpl_sale' && loan && inPerson) {
        planStarted = await startRepayments(tx, loan.id);
      }
    }

    await tx.auditLog.create({
      data: {
        userId: input.admin.id,
        action: `receipt_issued_${input.type}`,
        resource: 'receipt',
        resourceId: created.id,
        details: `${snapshot.receiptNumber} issued to ${customerName} for ${unit.bike.name} (chassis ${unit.chassisNumber}).`,
      },
    });

    return created.id;
  }, PLAN_START_TX);

  if (RECEIPT_EMAILS_ENABLED) await sendReceiptEmail(receiptId);
  await notifyPlanStarted(planStarted);

  // Let the customer know their receipt is in their account (in-app + push).
  const issued = await prisma.receipt.findUnique({ where: { id: receiptId }, select: { userId: true, number: true, type: true } });
  if (issued && input.type !== 'ownership_transfer') {
    const number = formatReceiptNumber(issued.number);
    await enqueueNotification({
      userId: issued.userId,
      // At handover the order is on its way to them: say so, and ask them to confirm it.
      type: handedOver ? 'order_shipped' : 'receipt_issued',
      title: handedOver ? 'Your bike is on its way' : 'Your bike receipt is ready',
      message: handedOver
        ? `Your bike has been assigned to you and receipt ${number} is in My receipts. Once you have it, tap "Confirm delivery" on your order in the app.`
        : `Receipt ${number} for your bike is now in your account under My receipts.`,
      channels: ['push'],
      payload: { receiptId },
    }).catch((err) => logger.warn({ error: err.message, receiptId }, 'Could not queue receipt notification'));
  }

  return receiptId;
}

/** Email the receipt to the customer, recording success or failure on the receipt. */
export async function sendReceiptEmail(receiptId: string): Promise<boolean> {
  const receipt = await prisma.receipt.findUnique({ where: { id: receiptId } });
  if (!receipt) return false;
  const s = receipt.snapshot as unknown as ReceiptSnapshot;
  try {
    const result = await sendEmail(
      s.customer.email,
      `Your DandoEv receipt ${s.receiptNumber}`,
      renderReceiptHtml(s, receipt.status === 'voided' && receipt.voidedAt ? { voided: { at: receipt.voidedAt.toISOString(), reason: receipt.voidReason || '' } } : {})
    );
    if (!result) throw new Error('Email is not configured (Resend API key missing)');
    await prisma.receipt.update({ where: { id: receiptId }, data: { emailedAt: new Date(), emailError: null } });
    return true;
  } catch (error: any) {
    logger.warn({ receiptId, error: error.message }, 'Receipt email failed');
    await prisma.receipt.update({ where: { id: receiptId }, data: { emailError: String(error.message).slice(0, 300) } });
    return false;
  }
}

/**
 * The BNPL sale receipt, issued by itself when the bike is handed over (the rider confirmed
 * pickup, or staff marked it received). The bike handed over is the one whose numbers are on
 * the plan: if its chassis isn't in the stock register yet it is added from those numbers.
 * Never throws: if a receipt can't be issued (e.g. KYC not finished) the plan stays under
 * Receipts → "Waiting for a bike" for staff to issue by hand. Returns the receipt id or null.
 */
export async function issueHandoverReceipt(loanId: string, staffId: string): Promise<string | null> {
  const log = logger.child({ service: 'handover-receipt', loanId });
  try {
    const loan = await prisma.loan.findUnique({
      where: { id: loanId },
      select: {
        bikeId: true, chassisNumber: true, bikeSerialNumber: true, batteryNumber1: true,
        receipts: { where: { status: 'issued', type: 'bnpl_sale' }, select: { id: true } },
      },
    });
    if (!loan || loan.receipts.length) return loan?.receipts[0]?.id ?? null;
    if (!loan.chassisNumber) { log.warn('No chassis on the plan; receipt left for staff'); return null; }

    const chassis = loan.chassisNumber.trim().toUpperCase();
    let unit = await prisma.bikeUnit.findUnique({ where: { chassisNumber: chassis } });
    if (!unit) {
      unit = await prisma.bikeUnit.create({
        data: {
          bikeId: loan.bikeId, chassisNumber: chassis, motorNumber: loan.bikeSerialNumber, batterySerial: loan.batteryNumber1,
          status: 'in_stock', createdBy: staffId, notes: `Added at handover of application ${loanId.slice(0, 8)}`,
        },
      });
    } else if (unit.bikeId !== loan.bikeId) {
      log.warn({ chassis }, 'Chassis on the plan is registered as another model; receipt left for staff');
      return null;
    } else if (unit.status === 'allocated') {
      // Reserved for this plan when its numbers were entered: free it so the receipt can take it.
      const forThisPlan = (unit.notes ?? '').includes(loanId.slice(0, 8));
      const taken = await prisma.receipt.count({ where: { bikeUnitId: unit.id, status: 'issued' } });
      if (!forThisPlan || taken > 0) { log.warn({ chassis }, 'Chassis already with another customer; receipt left for staff'); return null; }
      await prisma.bikeUnit.update({ where: { id: unit.id }, data: { status: 'in_stock' } });
    }

    const staff = await prisma.user.findUnique({ where: { id: staffId }, select: { firstName: true, lastName: true } });
    const name = [staff?.firstName, staff?.lastName].filter(Boolean).join(' ') || 'DandoEv staff';
    const id = await issueReceipt({ type: 'bnpl_sale', bikeUnitId: unit.id, loanId, admin: { id: staffId, name } });
    log.info({ receiptId: id, chassis }, 'Handover receipt issued');
    return id;
  } catch (error) {
    log.warn({ error: (error as Error).message }, 'Handover receipt not issued; left for staff');
    return null;
  }
}
