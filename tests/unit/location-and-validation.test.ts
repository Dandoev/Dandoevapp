import { describe, it, expect, vi, beforeEach } from 'vitest';

const settings: Record<string, string | undefined> = {};
vi.mock('@/lib/integration-settings', () => ({ getSetting: async (key: string) => settings[key] }));

import { distanceKm, classifyDistance, geocodeAddress } from '@/lib/address-check';
import { signupSchema, createLoanSchema, createOrderSchema, initializePaymentSchema } from '@/lib/schemas';
import { capturedLocationSchema } from '@/lib/location';
import { applicantDeviceLabel } from '@/lib/device-label';
import { calculateInstallment, isValidNigerianPhone, isValidBVN } from '@/lib/utils';

beforeEach(() => {
  for (const k of Object.keys(settings)) delete settings[k];
});

describe('application location vs stated address', () => {
  const vi_ = { lat: 6.4281, lng: 3.4219 };
  it('measures real distances', () => {
    expect(distanceKm(vi_, { lat: 6.6018, lng: 3.3515 })).toBeCloseTo(20.6, 0); // Victoria Island → Ikeja
    expect(Math.round(distanceKm(vi_, { lat: 9.0765, lng: 7.3986 }))).toBeGreaterThan(500); // Lagos → Abuja
    expect(distanceKm(vi_, vi_)).toBe(0);
  });
  it.each([
    [0.4, 'ROOFTOP', undefined, 'match'],
    [12, 'ROOFTOP', undefined, 'same_area'],
    [60, 'ROOFTOP', undefined, 'far'],
    [8, 'APPROXIMATE', undefined, 'match'], // address only placed to the town
    [30, 'APPROXIMATE', undefined, 'same_area'],
    [3, 'ROOFTOP', 1500, 'match'], // allows for 1.5 km GPS accuracy
  ])('%s km (%s, gps ±%s m) → %s', (km, precision, gps, expected) => {
    expect(classifyDistance(km, precision, gps)).toBe(expected);
  });

  it('geocodes through Google and handles "not found" and errors', async () => {
    settings.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY = 'test-key';
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      status: 'OK',
      results: [{ formatted_address: 'Adeola Odeku St, Lagos', geometry: { location: { lat: 6.43, lng: 3.41 }, location_type: 'GEOMETRIC_CENTER' } }],
    })));
    await expect(geocodeAddress('Adeola Odeku Street, Lagos')).resolves.toMatchObject({ latitude: 6.43, longitude: 3.41, precision: 'GEOMETRIC_CENTER' });
    expect(String(fetchMock.mock.calls[0][0])).toContain('components=country%3ANG');

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ status: 'ZERO_RESULTS', results: [] })));
    await expect(geocodeAddress('nowhere')).resolves.toBeNull();

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ status: 'REQUEST_DENIED', error_message: 'API not enabled' })));
    await expect(geocodeAddress('x')).rejects.toThrow(/REQUEST_DENIED/);
  });

  it('prefers the server geocoding key over the browser key', async () => {
    settings.GOOGLE_GEOCODING_API_KEY = 'server-key';
    settings.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY = 'browser-key';
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ status: 'ZERO_RESULTS' })));
    await geocodeAddress('x');
    expect(String(fetchMock.mock.calls[0][0])).toContain('key=server-key');
  });

  it('fails clearly when no Google key is set', async () => {
    await expect(geocodeAddress('x')).rejects.toThrow(/No Google API key/);
  });
});

describe('the device an application was sent from', () => {
  it('names the phone from what the app sends', () => {
    expect(applicantDeviceLabel({ brand: 'Samsung', model: 'SM-A546B', os: 'Android 14', appVersion: '1.1.2' }, null)).toBe('Samsung SM-A546B · Android 14 · DandoEv app 1.1.2');
    expect(applicantDeviceLabel({ brand: 'Tecno', model: 'TECNO KL4' }, null)).toBe('TECNO KL4 · DandoEv app');
  });
  it('falls back to the user-agent for older apps and the website', () => {
    expect(applicantDeviceLabel(undefined, 'DandoEv/1.1.2 (Android 14; Pixel 7)')).toBe('Pixel 7 · DandoEv app');
    expect(applicantDeviceLabel(undefined, 'DandoEV/1.1.2 (Android 14; Pixel 7)')).toBe('Pixel 7 · DandoEv app'); // the older spelling
    expect(applicantDeviceLabel(undefined, 'Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537.36')).toBe('Chrome on Windows');
    expect(applicantDeviceLabel(undefined, null)).toBe('Web browser');
  });
});

describe('input validation', () => {
  const signup = { firstName: 'Chinedu', lastName: 'Okafor', email: 'C@Example.com', password: 'Strong#Pass1' };
  it('accepts a valid signup and lower-cases the email', () => {
    const r = signupSchema.safeParse(signup);
    expect(r.success).toBe(true);
    expect(r.success && r.data.email).toBe('c@example.com');
  });
  it.each([['short1!A'.slice(0, 6)], ['nouppercase1!'], ['NoNumber!!'], ['NoSpecial123']])('rejects weak password %s', (password) => {
    expect(signupSchema.safeParse({ ...signup, password }).success).toBe(false);
  });

  it('rejects BVN / NIN that are not 11 digits on loan applications', () => {
    const loan = { bikeId: crypto.randomUUID(), bikeName: 'S', bikePrice: 1, loanAmount: 1, interestRate: 4, tenure: 12, monthlyRepayment: 1, totalRepayable: 1 };
    expect(createLoanSchema.safeParse(loan).success).toBe(true);
    expect(createLoanSchema.safeParse({ ...loan, bvn: '123' }).success).toBe(false);
    expect(createLoanSchema.safeParse({ ...loan, ninNumber: '1234567890a' }).success).toBe(false);
  });

  it('lets someone who does not share their location type where they are', () => {
    const loan = { bikeId: crypto.randomUUID(), bikeName: 'S', bikePrice: 1, loanAmount: 1, interestRate: 4, tenure: 12, monthlyRepayment: 1, totalRepayable: 1 };
    expect(createLoanSchema.safeParse({ ...loan, typedLocation: '12 Allen Avenue, Ikeja' }).success).toBe(true);
    expect(createLoanSchema.safeParse({ ...loan, typedLocation: ' a ' }).success).toBe(false);
  });

  it('rejects impossible coordinates for a shared location', () => {
    expect(capturedLocationSchema.safeParse({ latitude: 6.5, longitude: 3.4 }).success).toBe(true);
    expect(capturedLocationSchema.safeParse({ latitude: 95, longitude: 3.4 }).success).toBe(false);
    expect(capturedLocationSchema.safeParse({ latitude: 6.5, longitude: -200 }).success).toBe(false);
  });

  it('needs at least 1 of a bike (stock is checked on the server; pre-orders have no limit) and supports multi-item carts', () => {
    const order = { bikeId: crypto.randomUUID(), paymentMethod: 'card', deliveryAddress: '12 Main Street', deliveryCity: 'Lagos', deliveryState: 'Lagos', deliveryPhone: '08031234567' };
    expect(createOrderSchema.safeParse({ ...order, quantity: 1 }).success).toBe(true);
    expect(createOrderSchema.safeParse({ ...order, quantity: 0 }).success).toBe(false);
    expect(createOrderSchema.safeParse({ ...order, quantity: 20 }).success).toBe(true); // e.g. a pre-order
    expect(createOrderSchema.safeParse({ ...order, quantity: 1.5 }).success).toBe(false);

    const cartOrder = {
      items: [
        { bikeId: crypto.randomUUID(), quantity: 2 },
        { bikeId: crypto.randomUUID(), quantity: 1 },
      ],
      paymentMethod: 'card',
      deliveryType: 'pickup',
      deliveryPhone: '08031234567',
    };
    expect(createOrderSchema.safeParse(cartOrder).success).toBe(true);
    expect(createOrderSchema.safeParse({ ...cartOrder, items: [] }).success).toBe(false);
    expect(initializePaymentSchema.safeParse({ amount: 1_500_000, orderIds: [crypto.randomUUID(), crypto.randomUUID()] }).success).toBe(true);
  });

  it('validates Nigerian phone numbers and BVNs', () => {
    for (const p of ['08031234567', '+2348031234567', '07061234567', '09121234567', '08141234567']) expect(isValidNigerianPhone(p)).toBe(true);
    for (const p of ['0803123456', '12345678901', '06031234567']) expect(isValidNigerianPhone(p)).toBe(false);
    expect(isValidBVN('22212345678')).toBe(true);
    expect(isValidBVN('2221234567')).toBe(false);
  });
});

describe('BNPL instalment maths', () => {
  it('builds the total from price, flat interest and fees, with no savings', () => {
    const q = calculateInstallment(1_000_000, 4, 12);
    expect(q.totalInterest).toBe(480_000); // 4% × 12 months
    expect(q.healthInsuranceFee).toBe(100_000); // comprehensive insurance: 10% of ₦1,000,000
    expect(q.processingFee).toBe(20_000);
    expect(q.totalSavings).toBe(0); // savings are never part of a bike plan
    expect(q.totalRepayable).toBe(1_000_000 + 480_000 + 100_000 + 20_000);
    expect(q.numberOfInstallments).toBe(51); // weekly by default: floor(360 / 7)
    expect(q.installmentAmount * q.numberOfInstallments).toBeGreaterThanOrEqual(q.totalRepayable); // rounded up, never short
  });
});
