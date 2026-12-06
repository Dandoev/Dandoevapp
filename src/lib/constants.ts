import { DEFAULT_LOAN_TERMS } from './loan-terms';
// ============================================================
// E-Bike BNPL Platform - App Constants
// ============================================================
import { CreditCard, Building, Wallet, IdCard, BookOpen, Car } from 'lucide-react';

export const APP_NAME = 'DandoEv';
export const APP_TAGLINE = 'The future is here';
export const APP_DESCRIPTION = 'Nigeria\'s premier electric bike marketplace with flexible Buy Now, Pay Later options.';

export const CURRENCY = 'NGN';
export const CURRENCY_SYMBOL = '₦';

// BNPL Configuration — DEFAULTS ONLY. The live terms are set in Admin → Loan Settings
// (read them with useLoanTerms() on pages, getLoanTerms() on the server).
export const BNPL_CONFIG = {
    minDownPaymentPercent: 0,
    maxDownPaymentPercent: 0,
    defaultDownPaymentPercent: 0,
    interestRate: DEFAULT_LOAN_TERMS.interestRatePercent,
    processingFee: DEFAULT_LOAN_TERMS.processingFee,
    healthInsuranceFee: DEFAULT_LOAN_TERMS.healthInsuranceFee,
    dailySavings: DEFAULT_LOAN_TERMS.savingsPerDay,
    tenureOptions: DEFAULT_LOAN_TERMS.tenureOptions,
    defaultTenure: DEFAULT_LOAN_TERMS.defaultTenure,
    repaymentFrequencyDays: DEFAULT_LOAN_TERMS.repaymentIntervalDays,
    lateFeePercent: DEFAULT_LOAN_TERMS.lateFeePercent,
    gracePeriodDays: DEFAULT_LOAN_TERMS.gracePeriodDays,
    maxLoanAmount: DEFAULT_LOAN_TERMS.maxLoanAmount,
    minLoanAmount: DEFAULT_LOAN_TERMS.minLoanAmount,
    minMonthlyIncome: DEFAULT_LOAN_TERMS.minMonthlyIncome,
};

// Payment Methods
export const PAYMENT_METHODS = [
    { id: 'card', name: 'Debit/Credit Card', icon: CreditCard, description: 'Pay securely with your card' },
    { id: 'bank_transfer', name: 'Bank Transfer', icon: Building, description: 'Direct bank transfer' },
    { id: 'wallet', name: 'DandoEv Wallet', icon: Wallet, description: 'Pay from your wallet balance' },
] as const;

// KYC Document Types
export const KYC_DOCUMENT_TYPES = [
    { id: 'national_id', name: 'National Identity Number - NIN', icon: IdCard },
    { id: 'passport', name: 'International Passport', icon: BookOpen },
    { id: 'drivers_license', name: 'Driver\'s License', icon: Car },
] as const;

// Nigerian States
export const NIGERIAN_STATES = [
    'Abia', 'Adamawa', 'Akwa Ibom', 'Anambra', 'Bauchi', 'Bayelsa', 'Benue',
    'Borno', 'Cross River', 'Delta', 'Ebonyi', 'Edo', 'Ekiti', 'Enugu',
    'FCT Abuja', 'Gombe', 'Imo', 'Jigawa', 'Kaduna', 'Kano', 'Katsina',
    'Kebbi', 'Kogi', 'Kwara', 'Lagos', 'Nasarawa', 'Niger', 'Ogun',
    'Ondo', 'Osun', 'Oyo', 'Plateau', 'Rivers', 'Sokoto', 'Taraba',
    'Yobe', 'Zamfara',
];

// Employment Status Options
export const EMPLOYMENT_OPTIONS = [
    'Employed (Full-time)',
    'Employed (Part-time)',
    'Self-employed',
    'Business Owner',
    'Freelancer',
    'Civil Servant',
    'Unemployed',
    'Student',
    'Retired',
];

// Nigerian Banks
export const NIGERIAN_BANKS = [
    'Access Bank', 'Citibank Nigeria', 'Ecobank Nigeria', 'Fidelity Bank',
    'First Bank of Nigeria', 'First City Monument Bank', 'Globus Bank',
    'Guaranty Trust Bank', 'Heritage Bank', 'Jaiz Bank', 'Keystone Bank',
    'Kuda Bank', 'Opay', 'Palmpay', 'Polaris Bank', 'Providus Bank',
    'Stanbic IBTC Bank', 'Standard Chartered', 'Sterling Bank', 'SunTrust Bank',
    'Titan Trust Bank', 'Union Bank of Nigeria', 'United Bank for Africa',
    'Unity Bank', 'Wema Bank', 'Zenith Bank',
];

// Bike Categories
export const BIKE_CATEGORIES = [
    'Commuter',
    'Sports',
    'Cargo',
    'Off-Road',
    'Folding',
    'Delivery',
];

// Admin Roles
export const ADMIN_ROLES = [
    { id: 'super_admin', name: 'Super Admin', description: 'Full system access' },
    { id: 'finance_admin', name: 'Finance Admin', description: 'Payment & loan management' },
    { id: 'compliance_officer', name: 'Compliance Officer', description: 'KYC & compliance review' },
    { id: 'operations_admin', name: 'Operations Admin', description: 'Bike & order management' },
] as const;

// Relationship Types (for guarantor)
export const RELATIONSHIP_TYPES = [
    'Parent', 'Sibling', 'Spouse', 'Friend', 'Colleague',
    'Employer', 'Business Partner', 'Other',
];
