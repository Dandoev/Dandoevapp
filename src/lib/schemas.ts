// ============================================================
// Zod Schemas — All API Input Validation Schemas (Zod v4)
// ============================================================
import { z } from 'zod';
import { capturedLocationSchema } from './location';
import { applicantDeviceSchema } from './device-label';
import { savingsSelectionSchema } from './savings-plans';

// ---- Auth ----

export const signupSchema = z.object({
  firstName: z.string().min(2, 'First name must be at least 2 characters').max(100).trim(),
  lastName: z.string().min(2, 'Last name must be at least 2 characters').max(100).trim(),
  email: z.string().email('Invalid email address').max(255).trim().toLowerCase(),
  phone: z.string().optional(),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128)
    .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
    .regex(/[0-9]/, 'Password must contain at least one number')
    .regex(/[^A-Za-z0-9]/, 'Password must contain at least one special character'),
});

export const signinSchema = z.object({
  email: z.string().email('Invalid email address').trim().toLowerCase(),
  password: z.string().min(1, 'Password is required'),
});

// ---- Orders ----

export const orderItemSchema = z.object({
  bikeId: z.string().trim().min(1, 'Invalid bike ID').max(100),
  // In-stock bikes are limited by the stock left (checked on the server); pre-orders have no limit.
  quantity: z.number().int().min(1).max(100_000).default(1),
  /** One of the bike's colours (checked on the server). The same bike in two colours is two items. */
  color: z.string().trim().max(40).optional(),
});

export const createOrderSchema = z.object({
  bikeId: z.string().trim().min(1, 'Invalid bike ID').max(100).optional(),
  // In-stock bikes are limited by the stock left (checked on the server); pre-orders have no limit.
  quantity: z.number().int().min(1).max(100_000).default(1),
  color: z.string().trim().max(40).optional(),
  items: z.array(orderItemSchema).min(1).max(20).optional(),
  paymentMethod: z.enum(['card', 'bank_transfer', 'wallet', 'bnpl']),
  /** Home delivery (fee by state, set in Admin → Loan Settings) or free pick-up. */
  deliveryType: z.enum(['home', 'pickup']).default('home'),
  deliveryAddress: z.string().max(500).trim().optional(),
  deliveryCity: z.string().max(100).trim().optional(),
  deliveryState: z.string().max(50).trim().optional(),
  deliveryPhone: z.string().min(10).max(15).trim(),
  loanId: z.string().uuid().optional(),
  notes: z.string().max(1000).trim().optional(),
}).superRefine((d, ctx) => {
  if (!d.bikeId && (!d.items || d.items.length === 0)) {
    ctx.addIssue({ code: 'custom', path: ['items'], message: 'Add at least one item to your order' });
  }
  if (d.deliveryType !== 'home') return;
  if (!d.deliveryAddress || d.deliveryAddress.length < 5) ctx.addIssue({ code: 'custom', path: ['deliveryAddress'], message: 'Address is required' });
  if (!d.deliveryCity || d.deliveryCity.length < 2) ctx.addIssue({ code: 'custom', path: ['deliveryCity'], message: 'City is required' });
  if (!d.deliveryState || d.deliveryState.length < 2) ctx.addIssue({ code: 'custom', path: ['deliveryState'], message: 'State is required' });
});

// ---- Loans / BNPL Application ----

export const createLoanSchema = z.object({
  bikeId: z.string().trim().min(1, 'Invalid bike ID').max(100),
  bikeName: z.string().min(1).max(200).trim(),
  bikePrice: z.number().positive(),
  /** The colour they chose, one of the bike's colours (checked on the server). */
  color: z.string().trim().max(40).optional(),
  downPayment: z.number().min(0).default(0),
  loanAmount: z.number().positive(),
  interestRate: z.number().min(0).max(100),
  serviceFee: z.number().min(0).default(0),
  tenure: z.number().int().min(1).max(36),
  /** How often the customer chose to pay: 1 daily, 7 weekly, 30 monthly. Left out: the admin's default. */
  repaymentIntervalDays: z.number().int().optional(),
  monthlyRepayment: z.number().positive(),
  totalRepayable: z.number().positive(),
  // Delivery: the fee is worked out on the server from Loan Settings.
  deliveryType: z.enum(['pickup', 'home']).optional(),
  deliveryState: z.string().max(50).trim().optional(),
  // KYC / personal data
  dateOfBirth: z.string().optional(),
  address: z.string().max(500).trim().optional(),
  state: z.string().max(50).trim().optional(),
  city: z.string().max(100).trim().optional(),
  employmentStatus: z.string().max(50).optional(),
  monthlyIncome: z.number().positive().optional(),
  employerName: z.string().max(200).trim().optional(),
  employerAddress: z.string().max(500).trim().optional(),
  bvn: z.string().length(11, 'BVN must be 11 digits').regex(/^\d+$/).optional(),
  ninNumber: z.string().length(11, 'NIN must be 11 digits').regex(/^\d+$/).optional(),
  bankName: z.string().max(100).trim().optional(),
  bankAccountNumber: z.string().max(10).regex(/^\d+$/).optional(),
  bankAccountName: z.string().max(200).trim().optional(),
  // Guarantors (submitted separately)
  guarantors: z.array(z.object({
    fullName: z.string().min(2).max(200).trim(),
    email: z.string().email().optional(),
    phone: z.string().min(10).max(15).trim(),
    relationship: z.string().min(2).max(50).trim(),
    /** one family member or friend, and one working person (civil servant, company staff…) */
    kind: z.enum(['family_friend', 'professional']).optional(),
    jobType: z.string().min(2).max(60).trim().optional(),
  })).optional(),
  // Documents
  documents: z.array(z.object({
    type: z.enum(['national_id', 'passport', 'drivers_license', 'bvn_slip', 'utility_bill', 'bank_statement', 'selfie', 'signature', 'work_id']),
    fileUrl: z.string().url(),
    fileName: z.string().max(255),
  })).optional(),
  // Sent by older app versions; accepted but ignored (savings are separate from bike plans)
  savingsPlan: savingsSelectionSchema.optional(),
  // One-time location captured with the applicant's permission. Someone who refuses types where they
  // are instead (the app stores require that choice); staff see the application flagged.
  applicationLocation: capturedLocationSchema.optional(),
  typedLocation: z.string().trim().min(5, 'Enter the address or area you are applying from').max(200).optional(),
  // The phone they applied from (older app versions and the website: read from the user-agent)
  device: applicantDeviceSchema.optional().catch(undefined),
});

// ---- Payments ----

export const initializePaymentSchema = z.object({
  amount: z.number().positive('Amount must be positive'),
  orderId: z.string().uuid().optional(),
  orderIds: z.array(z.string().uuid()).min(1).max(20).optional(),
  loanId: z.string().uuid().optional(),
  repaymentId: z.string().uuid().optional(),
  callbackUrl: z.string().url().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  /** Limit the Paystack checkout, e.g. ['card'] when the customer chose "Debit card". */
  channels: z.array(z.enum(['card', 'bank', 'ussd', 'bank_transfer', 'qr', 'mobile_money'])).min(1).max(6).optional(),
});

// ---- Admin ----

export const loanActionSchema = z.object({
  action: z.enum(['approve', 'reject']),
  adminNotes: z.string().max(2000).trim().optional(),
  rejectionReason: z.string().max(1000).trim().optional(),
  /** Approve: the physical bike allocated to this plan (bike serial, chassis and main battery are required). */
  hardware: z.object({
    chassisNumber: z.string().trim().min(2, 'Enter the chassis / frame number').max(80),
    batteryNumber1: z.string().trim().min(2, 'Enter the battery number').max(80),
    chargerNumber: z.string().trim().min(2, 'Enter the charger number').max(80),
    batteryNumber2: z.string().trim().max(80).optional(),
    bikeSerialNumber: z.string().trim().max(80).optional(),
    /** GPS tracker IMEI: 15 digits (optional). */
    imeiNumber: z.string().trim().regex(/^[0-9]{15}$/,'The IMEI is 15 digits').optional().or(z.literal('')),
  }).optional(),
  /** Approve: when (and where) the rider comes to pick up the bike. The bike is assigned on that day. */
  pickup: z.object({
    at: z.string().datetime({ offset: true }),
    place: z.string().trim().max(200).optional(),
    note: z.string().trim().max(300).optional(),
  }).optional(),
  /** Underwriter confirms identity, earnings and guarantors were checked by hand: approve despite blockers. */
  override: z.boolean().optional(),
});

// ---- User Profile Update ----

export const updateProfileSchema = z.object({
  firstName: z.string().min(2).max(100).trim().optional(),
  lastName: z.string().min(2).max(100).trim().optional(),
  phone: z.string().min(10).max(15).trim().optional(),
  dateOfBirth: z.string().optional(),
  address: z.string().max(500).trim().optional(),
  city: z.string().max(100).trim().optional(),
  state: z.string().max(50).trim().optional(),
});

// ---- Inventory / Bikes ----

export const createBikeSchema = z.object({
  name: z.string().min(2, 'Name must be at least 2 characters').max(200).trim(),
  brand: z.string().min(2).max(100).trim(),
  model: z.string().max(100).trim().optional(),
  description: z.string().max(2000).trim().optional(),
  price: z.number().positive('Price must be positive'),
  category: z.string().max(100).trim().optional(),
  stockQuantity: z.number().int().min(0).default(0),
  availability: z.enum(['in_stock', 'out_of_stock', 'pre_order']).default('in_stock'),
  bnplEligible: z.boolean().default(true),
  bnplMinDownPayment: z.number().min(0).max(100).default(0),
  features: z.array(z.string().trim().max(120)).max(30).optional(),
  colors: z.array(z.string().trim().max(40)).max(20).optional(),
  // Specifications shown on the bike pages
  motorPower: z.number().int().min(0).max(100_000).optional(),      // watts
  batteryCapacity: z.number().int().min(0).max(100_000).optional(), // Ah
  batteryVolts: z.number().int().min(0).max(200).nullable().optional(),
  tyres: z.string().trim().max(120).nullable().optional(),
  brakes: z.string().trim().max(120).nullable().optional(),
  dashboard: z.string().trim().max(120).nullable().optional(),
  maxLoadKg: z.number().int().min(0).max(2_000).nullable().optional(),
  rangeKm: z.number().int().min(0).max(2_000).optional(),
  topSpeed: z.number().int().min(0).max(300).optional(),            // km/h
  weight: z.number().min(0).max(1_000).optional(),                  // kg
  chargingTime: z.number().min(0).max(99).optional(),               // hours
  warranty: z.string().trim().max(100).optional(),
});

export const updateBikeSchema = createBikeSchema.partial();

// Export types inferred from schemas
export type SignupInput = z.infer<typeof signupSchema>;
export type SigninInput = z.infer<typeof signinSchema>;
export type CreateOrderInput = z.infer<typeof createOrderSchema>;
export type CreateLoanInput = z.infer<typeof createLoanSchema>;
export type InitializePaymentInput = z.infer<typeof initializePaymentSchema>;
export type LoanActionInput = z.infer<typeof loanActionSchema>;
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;
