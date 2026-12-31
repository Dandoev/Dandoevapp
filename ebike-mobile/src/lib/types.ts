/** Shapes returned by the DandoEv API (decimals arrive as strings or numbers). */
export type Num = number | string;

export type Bike = {
  id: string;
  name: string;
  brand: string;
  model?: string | null;
  description?: string | null;
  price: Num;
  images: string[];
  category?: string | null;
  rangeKm?: number | null;
  topSpeed?: number | null;
  chargingTime?: Num | null;
  motorPower?: number | null;
  availability: 'in_stock' | 'out_of_stock' | 'pre_order';
  stockQuantity?: number;
  bnplEligible: boolean;
  features?: string[];
  weight?: Num | null;
  warranty?: string | null;
  colors?: string[];
  rating?: Num | null;
  reviewCount?: number;
  /** Worked out by the server (src/lib/bike-specs.ts); missing on a bike saved by an older app version. */
  specs?: BikeSpecs;
};

export type BikeSpecs = {
  batteryVolts: number | null; batteryAh: number | null; batteryWh: number | null;
  tyres: string | null; brakes: string | null; dashboard: string | null; maxLoadKg: number | null;
  pedalRangeKm: number | null; extras: string[];
};

export type RepaymentStatus = 'upcoming' | 'paid' | 'overdue' | 'failed' | 'partial';
export type Repayment = {
  id: string;
  loanId: string;
  installmentNumber: number;
  amount: Num;
  amountPaid: Num;
  dueDate: string;
  paidDate?: string | null;
  status: RepaymentStatus;
  lateFee: Num;
};

export type LoanStatus = 'pending' | 'under_review' | 'approved' | 'rejected' | 'active' | 'completed' | 'defaulted';
export type Guarantor = { id: string; fullName: string; phone: string; relationship: string; status: 'invited' | 'registered' | 'accepted' | 'declined' };
export type Loan = {
  id: string;
  status: LoanStatus;
  /** Approved: when (and where) to come and pick up the bike. */
  pickup?: { at: string; place: string | null; note: string | null } | null;
  bikePrice: Num;
  /** The colour they chose. */
  bikeColor?: string | null;
  tenure: number;
  monthlyRepayment: Num;
  /** Days between repayments (7 = weekly). Older loans: 2. */
  repaymentIntervalDays?: number;
  totalRepayable: Num;
  rejectionReason?: string | null;
  createdAt: string;
  approvedAt?: string | null;
  /** Set the day the customer received the bike: repayments start that day. */
  disbursedAt?: string | null;
  /** Mono affordability across the bank accounts they connected. */
  affordability?: Affordability | null;
  /** Being reviewed without the phone's location: they can still add it. */
  needsLocation?: boolean;
  /** Staff asked them to add it. */
  locationRequested?: boolean;
  bike: { name: string; brand: string; price: Num; images: string[] };
  guarantors: Guarantor[];
  repayments: Repayment[];
};

export type OrderStatus = 'pending' | 'confirmed' | 'processing' | 'shipped' | 'delivered' | 'cancelled';
export type Order = {
  id: string;
  status: OrderStatus;
  totalAmount: Num;
  quantity?: number;
  /** The colour they chose. */
  bikeColor?: string | null;
  /** Set when the order is the bike for a payment plan (paid through the plan, not here). */
  loanId?: string | null;
  isPreorder?: boolean;
  trackingNumber?: string | null;
  deliveryAddress?: string | null;
  deliveryCity?: string | null;
  createdAt: string;
  updatedAt: string;
  bike: { name: string; brand: string; images: string[] };
};

export type Notification = { id: string; type: string; title: string; message: string; isRead: boolean; createdAt: string };

export type Savings = {
  mainBalance: number;
  lockedSaving: number;
  lockedUntil: string;
  loanStatus: string;
  savingsPerDay?: number;
  savingsPlan?: {
    type?: string;
    intervalLabel?: string;
    interestRatePercent?: number;
    monthlyContribution?: number;
    estimatedInterest?: number;
  } | null;
  dailyStats: { collected: number; missed: number; pending: number; total: number };
  /** Savings plans they started themselves (older servers: missing). */
  own?: {
    id: string; amount: number; intervalDays: number; source?: string; savedAmount: number; releaseDate: string; missedCount: number;
    /** Saving days for the calendar; `owed` ones are collected at the next top-up (older servers: missing). */
    days?: { collected: number; missed: number; pending: number; total: number; owed: number; owedAmount: number };
  }[];
  /** Bike plan savings and their own plans together. */
  totalSaved?: number;
};

export type Me = {
  id: string;
  /** null for accounts made with a phone number only */
  email: string | null;
  phoneOnly?: boolean;
  /** Profile photo: a link that works for an hour, or null. */
  profileImageUrl?: string | null;
  dateOfBirth?: string | null;
  createdAt?: string;
  address?: string | null;
  city?: string | null;
  state?: string | null;
  /** Areas they ride in. Missing on older servers. */
  workAreas?: string[];
  bankName?: string | null;
  bankAccountName?: string | null;
  bvnVerified?: boolean;
  ninVerified?: boolean;
  /** null: the rider can still correct their name; otherwise why not. Missing on older servers. */
  nameLock?: 'verified' | 'plan' | null;
  firstName: string;
  lastName: string;
  middleName?: string | null;
  phone?: string | null;
  kycStatus: string;
  customerStatus: string;
  isPhoneVerified?: boolean;
  isEmailVerified?: boolean;
};

export type TransactionKind = 'repayment' | 'savings' | 'topup' | 'late_fee' | 'withdrawal' | 'order' | 'refund' | 'other';
export type Transaction = {
  id: string;
  kind: TransactionKind;
  title: string;
  subtitle: string | null;
  amount: number;
  status: 'success' | 'pending' | 'failed';
  date: string;
};

export type SignInEvent = {
  id: string;
  channel: 'web' | 'mobile';
  device: string;
  city: string | null;
  region: string | null;
  country: string | null;
  flagged: boolean;
  flagReason: string | null;
  review: 'needed' | 'confirmed' | 'disowned' | null;
  createdAt: string;
};

export type SavingsDay = { date: string; status: 'pending' | 'collected' | 'missed'; amount: number };

export type DocumentType = 'national_id' | 'passport' | 'drivers_license' | 'bvn_slip' | 'utility_bill' | 'bank_statement' | 'selfie' | 'signature' | 'work_id';
export type KycOverview = {
  kycStatus: string;
  profileComplete: boolean;
  phoneVerified: boolean;
  phone: string | null;
  bvnVerified: boolean;
  address?: string | null;
  state?: string | null;
  documents: { id: string; type: DocumentType; status: 'pending' | 'verified' | 'rejected'; uploadedAt: string; verifiedAt: string | null; rejectionReason?: string | null }[];
};

export type FundingAccount = { available: true; bankName: string; accountNumber: string; accountName: string };

export type Affordability = 'needs_more_evidence' | 'passed' | 'exhausted';

/** GET /api/credit-check: bank-check progress and plan options for an application. */
export type CreditCheckInfo = {
  status: 'not_started' | 'not_finished' | 'checking' | 'done' | 'failed';
  bankName: string | null;
  accountLast4: string | null;
  affordability: Affordability | null;
  /** Why another account is needed (older servers leave it out: treated as cannot_afford). */
  affordabilityReason?: 'cannot_afford' | 'unreadable' | 'requested';
  /** The account they connected is a business account. */
  business?: boolean;
  accountsChecked: number;
  accountsAllowed: number;
  accounts: { bankName: string | null; accountLast4: string | null; state: 'checked' | 'checking' | 'failed'; message: string | null }[];
  planChangesLeft: number;
  suggestions: {
    sameBike: { tenure: number; installmentAmount: number; numberOfInstallments: number; totalRepayable: number; fits: boolean }[];
    otherBikes: { bikeId: string; name: string; image: string | null; price: number; tenure: number; installmentAmount: number; numberOfInstallments: number }[];
  } | null;
  offer: { tenure: number; installmentAmount: number; numberOfInstallments: number; totalRepayable: number; repaymentIntervalDays: number; note: string | null } | null;
};

export type StepState = 'not_started' | 'pending' | 'needs_info' | 'verified' | 'rejected' | 'expired';

/** GET /api/kyc/status */
/** What one verification level allows (admin-set in Loan Settings). */
export type LevelLimit = { level: 1 | 2 | 3; maxLoan: number; maxBikes: number; needs: string };

/**
 * GET /api/kyc/status — single flat KYC checklist (no levels).
 */
export type KycProgress = {
  details: { state: StepState; missing: string[] };
  rider: { state: StepState; platforms: { platform: string; state: StepState; expiresAt: string | null; rejectionReason: string | null }[] };
  level1: { state: StepState; bvn: StepState; nin: StepState };
  level2: { state: StepState; nin: StepState; idDocument: StepState; selfie: StepState; method: 'mono' | 'manual' | null };
  level3: { state: StepState; method: 'visit' | 'document' | null };
  /** Step 6 (last): two guarantors. Missing on older servers. */
  guarantors?: { state: StepState; added: number; accepted: number; declined: number };
  verifiedLevel: 0 | 1 | 2 | 3;
  kycCompleted?: boolean;
  kycVerified?: boolean;
  riderVerified: boolean;
  nextStep: 'details' | 'rider' | 'level1' | 'level2' | 'level3' | 'guarantors' | 'complete';
  limits?: {
    level: 0 | 1 | 2 | 3;
    limits: LevelLimit[];
    current: { maxLoan: number; maxBikes: number };
    open: { bikes: number; amount: number };
  };
};

/** GET /api/rider-platforms */
export type RiderPlatform = { id: string; name: string; slug: string; logoUrl: string | null; requiresRiderId: boolean; riderIdLabel: string | null; instructions: string | null };
