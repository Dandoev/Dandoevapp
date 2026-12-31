// Admin records (Payments & Records): BNPL payments statement, outright purchases, BNPL plans.
import { formatInvoiceNumber } from './invoices';
import prisma from './prisma';
import { stillOwed } from './admin-figures';

export type Kind = 'bnpl_payments' | 'outright' | 'bnpl';
export type Col = { key: string; label: string; money?: boolean };
export type Row = Record<string, string | number | null>;

export const COLUMNS: Record<Kind, Col[]> = {
  bnpl_payments: [
    { key: 'paidOn', label: 'Date paid' }, { key: 'rider', label: 'Rider' }, { key: 'phone', label: 'Phone' },
    { key: 'plan', label: 'Plan ref' }, { key: 'bike', label: 'Bike' }, { key: 'instalment', label: 'Instalment' },
    { key: 'dueOn', label: 'Due date' }, { key: 'due', label: 'Amount due', money: true }, { key: 'lateFee', label: 'Late fee', money: true },
    { key: 'paid', label: 'Amount paid', money: true }, { key: 'status', label: 'Status' },
    { key: 'paidBy', label: 'Paid by' }, { key: 'charged', label: 'Charged on Paystack/Mono', money: true },
    { key: 'ourFee', label: 'DandoEv charge', money: true }, { key: 'gatewayFee', label: 'Paystack fee', money: true },
    { key: 'providerRef', label: 'Paystack / Mono ref' }, { key: 'reference', label: 'Reference' },
  ],
  outright: [
    { key: 'date', label: 'Date' }, { key: 'order', label: 'Order ref' }, { key: 'rider', label: 'Rider' }, { key: 'phone', label: 'Phone' },
    { key: 'bike', label: 'Bike' }, { key: 'qty', label: 'Qty' }, { key: 'unitPrice', label: 'Unit price', money: true },
    { key: 'insuranceFee', label: 'Insurance', money: true }, { key: 'processingFee', label: 'Processing fee', money: true },
    { key: 'deliveryFee', label: 'Delivery', money: true }, { key: 'total', label: 'Total', money: true }, { key: 'delivery', label: 'Delivery to' },
    { key: 'preorder', label: 'Pre-order' }, { key: 'status', label: 'Status' }, { key: 'reference', label: 'Payment reference' },
  ],
  bnpl: [
    { key: 'approvedOn', label: 'Approved' }, { key: 'plan', label: 'Plan ref' }, { key: 'invoice', label: 'Invoice' }, { key: 'rider', label: 'Rider' },
    { key: 'phone', label: 'Phone' }, { key: 'bike', label: 'Bike' }, { key: 'chassis', label: 'Chassis' }, { key: 'tenure', label: 'Months' },
    { key: 'instalment', label: 'Each payment', money: true }, { key: 'total', label: 'Total repayable', money: true },
    { key: 'paid', label: 'Paid to date', money: true }, { key: 'balance', label: 'Balance', money: true }, { key: 'status', label: 'Status' },
  ],
};

const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);
const name = (u: { firstName: string; lastName: string } | null | undefined) => (u ? `${u.firstName} ${u.lastName}`.trim() : null);
const ref = (id: string) => id.slice(0, 8).toUpperCase();

function range(p: URLSearchParams) {
  const from = p.get('from') ? new Date(`${p.get('from')}T00:00:00.000Z`) : null;
  const to = p.get('to') ? new Date(`${p.get('to')}T23:59:59.999Z`) : null;
  return { ...(from && !Number.isNaN(+from) ? { gte: from } : {}), ...(to && !Number.isNaN(+to) ? { lte: to } : {}) };
}

export async function rowsFor(kind: Kind, p: URLSearchParams): Promise<{ rows: Row[]; totals: Record<string, number> }> {
  const when = range(p);
  const q = (p.get('q') || '').trim().toLowerCase();
  const match = (r: Row) => !q || Object.values(r).some((v) => String(v ?? '').toLowerCase().includes(q));

  if (kind === 'bnpl_payments') {
    const reps = await prisma.repayment.findMany({
      where: { amountPaid: { gt: 0 }, ...(Object.keys(when).length ? { paidDate: when } : {}) },
      orderBy: [{ paidDate: 'desc' }, { dueDate: 'desc' }],
      take: 5000,
      select: {
        id: true, installmentNumber: true, amount: true, amountPaid: true, lateFee: true, dueDate: true, paidDate: true, status: true, paymentReference: true,
        loanRelation: { select: { id: true, userId: true, numberOfInstallments: true, bike: { select: { name: true } }, user: { select: { firstName: true, lastName: true, phone: true } } } },
      },
    });
    // How each instalment was actually paid: a bank/card payment made for it (Pay now tops up the wallet with
    // metadata.payFor = the repayment, then the wallet pays it), or a direct debit / card charge linked to it.
    const ids = new Set(reps.map((r) => r.id));
    const riders = [...new Set(reps.map((r) => r.loanRelation.userId))];
    const txs = riders.length
      ? await prisma.paymentTransaction.findMany({
          where: { status: 'success', userId: { in: riders } },
          select: { repaymentId: true, provider: true, providerRef: true, amount: true, metadata: true },
        })
      : [];
    const paidWith = new Map<string, typeof txs>();
    for (const t of txs) {
      const m = (t.metadata ?? {}) as Record<string, unknown>;
      const key = t.repaymentId ?? (typeof m.payFor === 'string' ? m.payFor : null);
      if (key && ids.has(key)) paidWith.set(key, [...(paidWith.get(key) ?? []), t]);
    }
    const how = (id: string) => {
      const list = paidWith.get(id);
      if (!list?.length) return { paidBy: 'Wallet', charged: null, ourFee: null, gatewayFee: null, providerRef: null };
      let charged = 0, ourFee = 0, gatewayFee = 0;
      const by: string[] = [], refs: string[] = [];
      for (const t of list) {
        const m = (t.metadata ?? {}) as Record<string, unknown>;
        // amount = what we asked Paystack/Mono for (instalment + our charge). Paystack's fee is its own; if
        // Paystack is set to pass charges to the customer, the rider paid it on top of `charged`.
        charged += Number(t.amount);
        ourFee += Number(m.fee ?? m.serviceCharge ?? 0) || 0;
        gatewayFee += Number(m.paystackFee ?? 0) || 0;
        const method = typeof m.payerMethod === 'string' ? m.payerMethod.replace(/\s*\((Paystack|Mono)\)$/, '') : (t.providerRef?.startsWith('DDP') ? 'Direct debit' : null);
        const bank = typeof m.payerBank === 'string' ? m.payerBank : null;
        by.push([t.provider === 'mono' ? 'Mono' : 'Paystack', method, bank].filter(Boolean).join(' · '));
        if (t.providerRef) refs.push(t.providerRef);
      }
      const r2 = (n: number) => Math.round(n * 100) / 100;
      return { paidBy: [...new Set(by)].join(', '), charged: r2(charged), ourFee: r2(ourFee), gatewayFee: gatewayFee ? r2(gatewayFee) : null, providerRef: refs.join(', ') || null };
    };
    const rows = reps.map((r): Row => ({
      paidOn: day(r.paidDate), rider: name(r.loanRelation.user), phone: r.loanRelation.user.phone, plan: ref(r.loanRelation.id),
      bike: r.loanRelation.bike?.name ?? null, instalment: `${r.installmentNumber}${r.loanRelation.numberOfInstallments ? ` of ${r.loanRelation.numberOfInstallments}` : ''}`,
      dueOn: day(r.dueDate), due: Number(r.amount), lateFee: Number(r.lateFee), paid: Number(r.amountPaid), status: r.status, ...how(r.id), reference: r.paymentReference,
    })).filter(match);
    return { rows, totals: { payments: rows.length, paid: rows.reduce((s, r) => s + Number(r.paid), 0), lateFees: rows.reduce((s, r) => s + Number(r.lateFee), 0) } };
  }

  if (kind === 'outright') {
    const orders = await prisma.order.findMany({
      where: { loanId: null, status: { in: ['confirmed', 'processing', 'shipped', 'delivered'] }, ...(Object.keys(when).length ? { createdAt: when } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 5000,
      select: {
        id: true, createdAt: true, quantity: true, unitPrice: true, insuranceFee: true, processingFee: true, deliveryFee: true, totalAmount: true, deliveryType: true, deliveryCity: true,
        deliveryState: true, isPreorder: true, status: true,
        bike: { select: { name: true } }, user: { select: { firstName: true, lastName: true, phone: true } },
        transactions: { where: { status: 'success' }, select: { providerRef: true, id: true }, take: 1 },
      },
    });
    const rows = orders.map((o): Row => ({
      date: day(o.createdAt), order: ref(o.id), rider: name(o.user), phone: o.user.phone, bike: o.bike.name, qty: o.quantity,
      unitPrice: Number(o.unitPrice), insuranceFee: Number(o.insuranceFee), processingFee: Number(o.processingFee), deliveryFee: Number(o.deliveryFee), total: Number(o.totalAmount),
      delivery: o.deliveryType === 'pickup' ? 'Pick-up' : [o.deliveryCity, o.deliveryState].filter(Boolean).join(', ') || 'Home delivery',
      preorder: o.isPreorder ? 'Yes' : 'No', status: o.status, reference: o.transactions[0]?.providerRef ?? o.transactions[0]?.id ?? null,
    })).filter(match);
    return { rows, totals: { orders: rows.length, bikes: rows.reduce((s, r) => s + Number(r.qty), 0), total: rows.reduce((s, r) => s + Number(r.total), 0) } };
  }

  const loans = await prisma.loan.findMany({
    where: { status: { in: ['approved', 'active', 'completed', 'defaulted'] }, ...(Object.keys(when).length ? { approvedAt: when } : {}) },
    orderBy: { approvedAt: 'desc' },
    take: 5000,
    select: {
      id: true, approvedAt: true, createdAt: true, tenure: true, monthlyRepayment: true, totalRepayable: true, chassisNumber: true, status: true,
      bike: { select: { name: true } }, user: { select: { firstName: true, lastName: true, phone: true } },
      invoice: { select: { number: true } }, repayments: { select: { amount: true, amountPaid: true, lateFee: true } },
    },
  });
  const rows = loans.map((l): Row => {
    const paid = l.repayments.reduce((s, r) => s + Number(r.amountPaid), 0);
    const total = Number(l.totalRepayable ?? 0);
    // From the schedule, late fees included: what they paid may include fees that aren't in the total.
    const balance = l.repayments.length ? l.repayments.reduce((s, r) => s + stillOwed(r), 0) : total - paid;
    return {
      approvedOn: day(l.approvedAt ?? l.createdAt), plan: ref(l.id), invoice: l.invoice ? formatInvoiceNumber(l.invoice.number) : null,
      rider: name(l.user), phone: l.user.phone, bike: l.bike?.name ?? null, chassis: l.chassisNumber, tenure: l.tenure,
      instalment: Number(l.monthlyRepayment ?? 0), total, paid, balance: Math.max(0, Math.round(balance * 100) / 100), status: l.status,
    };
  }).filter(match);
  return {
    rows,
    totals: { plans: rows.length, financed: rows.reduce((s, r) => s + Number(r.total), 0), paid: rows.reduce((s, r) => s + Number(r.paid), 0), outstanding: rows.reduce((s, r) => s + Number(r.balance), 0) },
  };
}

