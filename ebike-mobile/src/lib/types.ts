/** Shapes returned by the DandoEV API (decimals arrive as strings or numbers). */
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
  bnplEligible: boolean;
  features?: string[];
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
  bikePrice: Num;
  tenure: number;
  monthlyRepayment: Num;
  /** Days between repayments (7 = weekly). Older loans: 2. */
  repaymentIntervalDays?: number;
  totalRepayable: Num;
  rejectionReason?: string | null;
  createdAt: string;
  approvedAt?: string | null;
  bike: { name: string; brand: string; price: Num; images: string[] };
  guarantors: Guarantor[];
  repayments: Repayment[];
};

export type OrderStatus = 'pending' | 'confirmed' | 'processing' | 'shipped' | 'delivered' | 'cancelled';
export type Order = {
  id: string;
  status: OrderStatus;
  totalAmount: Num;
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
  dailyStats: { collected: number; missed: number; pending: number; total: number };
};

export type Me = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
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
  documents: { id: string; type: DocumentType; status: 'pending' | 'verified' | 'rejected'; uploadedAt: string; verifiedAt: string | null }[];
};

export type FundingAccount = { available: true; bankName: string; accountNumber: string; accountName: string };
