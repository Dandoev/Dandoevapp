import { describe, it, expect } from 'vitest';
import {
  formatReceiptNumber,
  parseReceiptNumber,
  ownershipStatement,
  renderReceiptHtml,
  type ReceiptSnapshot,
} from '@/lib/receipts';

const base: ReceiptSnapshot = {
  receiptNumber: 'DEV-RCP-000042',
  type: 'full_payment',
  issuedAt: '2026-12-03T10:00:00.000Z',
  issuedBy: 'Ada Admin',
  company: 'DandoEv Limited',
  customer: { name: 'Chinedu Okafor', email: 'chinedu@example.com', phone: '08031234567', address: '12 Adeola Odeku St, Lagos' },
  bike: {
    name: 'S-Series', brand: 'Dando', model: 'S1', category: 'Delivery', color: 'Blue',
    chassisNumber: 'DNDCH0001', motorNumber: 'MTR001', batterySerial: 'BAT001',
    motorPowerW: 1500, batteryCapacityWh: 2400, rangeKm: 90, topSpeedKmh: 55, warranty: '12 months',
  },
  payment: { method: 'card', reference: 'PSK-123', amountPaid: 850000, totalPrice: 850000, currency: 'NGN' },
  bnpl: null,
  ownershipStatement: null,
};

describe('receipt numbers', () => {
  it('formats with leading zeros', () => {
    expect(formatReceiptNumber(1)).toBe('DEV-RCP-000001');
    expect(formatReceiptNumber(123456)).toBe('DEV-RCP-123456');
  });
  it.each([['DEV-RCP-000123', 123], ['dev-rcp-7', 7], ['RCP-45', 45], ['12', 12]])('parses %s', (q, n) => {
    expect(parseReceiptNumber(q)).toBe(n);
  });
  it('does not mistake names or chassis numbers for receipt numbers', () => {
    expect(parseReceiptNumber('Chinedu')).toBeNull();
    expect(parseReceiptNumber('LX1234AB')).toBeNull();
  });
});

describe('ownership wording', () => {
  it('full payment receipts have no ownership clause', () => {
    expect(ownershipStatement('full_payment', 'S-Series', 'CH1', 'Chinedu')).toBeNull();
  });
  it('BNPL receipts say the bike remains DandoEv property', () => {
    const s = ownershipStatement('bnpl_sale', 'S-Series', 'CH1', 'Chinedu', 'loan-1')!;
    expect(s).toContain('remains the property of DandoEv Limited');
    expect(s).toContain('CH1');
    expect(s).toContain('loan-1');
  });
  it('ownership transfer receipts say ownership passed to the customer', () => {
    expect(ownershipStatement('ownership_transfer', 'S-Series', 'CH1', 'Chinedu', 'loan-1')).toContain('has passed from DandoEv Limited to Chinedu');
  });
});

describe('receipt rendering', () => {
  it('shows the customer, bike, chassis and price', () => {
    const html = renderReceiptHtml(base);
    for (const text of ['DEV-RCP-000042', 'Chinedu Okafor', 'Dando S-Series', 'DNDCH0001', 'MTR001', 'BAT001', 'Paid in Full']) {
      expect(html).toContain(text);
    }
    expect(html).toContain('850,000.00');
  });

  it('a full payment receipt does not mention DandoEv ownership', () => {
    expect(renderReceiptHtml(base)).not.toContain('remains the property');
  });

  it('a BNPL receipt shows the ownership clause and the balance', () => {
    const html = renderReceiptHtml({
      ...base,
      type: 'bnpl_sale',
      bnpl: { loanId: 'loan-1', tenureMonths: 12, totalRepayable: 1200000, paidToDate: 100000, balance: 1100000, installmentsPaid: 10, installmentsTotal: 180, nextDueDate: '2026-12-05T00:00:00.000Z', nextDueAmount: 6667 },
      ownershipStatement: ownershipStatement('bnpl_sale', 'S-Series', 'DNDCH0001', 'Chinedu Okafor', 'loan-1'),
    });
    expect(html).toContain('remains the property of DandoEv Limited');
    expect(html).toContain('1,100,000.00');
    expect(html).toContain('10 of 180');
  });

  it('escapes customer-supplied text so it cannot inject HTML', () => {
    const html = renderReceiptHtml({ ...base, customer: { ...base.customer, name: '<img src=x onerror=alert(1)>' } });
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
  });

  it('marks voided receipts clearly', () => {
    expect(renderReceiptHtml(base, { voided: { at: '2026-12-04T00:00:00.000Z', reason: 'Wrong chassis' } })).toContain('VOID');
  });
});
