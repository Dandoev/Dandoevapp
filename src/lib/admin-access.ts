// ============================================================
// Who sees which part of the admin dashboard. One place to change it.
// The server APIs check roles too (withRoles); this decides what each role is shown.
// Only the super admin manages integration keys (API keys), staff and settings.
// ============================================================

export type StaffRole = 'super_admin' | 'finance_admin' | 'compliance_officer' | 'operations_admin';

export const STAFF_ROLES: StaffRole[] = ['super_admin', 'finance_admin', 'compliance_officer', 'operations_admin'];

export const ROLE_LABEL: Record<StaffRole, string> = {
  super_admin: 'Super admin',
  finance_admin: 'Finance admin',
  compliance_officer: 'Compliance admin',
  operations_admin: 'Logistics admin',
};

const ALL: StaffRole[] = STAFF_ROLES;
const SUPER: StaffRole[] = ['super_admin'];

/** Dashboard sections and the roles that see them. */
export const SECTION_ACCESS = {
  overview: ALL,
  applications: ALL,
  compliance: ['super_admin', 'compliance_officer'],
  deletions: ['super_admin', 'compliance_officer'],
  riders: ['super_admin', 'compliance_officer', 'operations_admin'],
  fleet: ['super_admin', 'compliance_officer', 'operations_admin'],
  bikes: ['super_admin', 'operations_admin'],
  sales: ['super_admin', 'finance_admin', 'operations_admin'],
  payments: ['super_admin', 'finance_admin'],
  // Money in and out: payments and who paid them, fees, payouts, expenses, wallets.
  money: ['super_admin', 'finance_admin'],
  'bank-accounts': ['super_admin', 'finance_admin'],
  reconciliation: ['super_admin', 'finance_admin'],
  defaults: ['super_admin', 'finance_admin'],
  reports: ['super_admin', 'finance_admin'],
  notifications: ['super_admin', 'finance_admin', 'operations_admin'],
  activity: ['super_admin', 'compliance_officer'],
  'loan-settings': ['super_admin', 'finance_admin'],
  // Customers list: reset KYC / delete account (super admin and logistics admin).
  users: ['super_admin', 'operations_admin'],
  // Rider operations (bikes, batteries, swap stations, road reports). Control actions are role-checked again by the API.
  'ops-overview': ALL,
  'ops-bikes': ['super_admin', 'operations_admin', 'compliance_officer'],
  'ops-batteries': ['super_admin', 'operations_admin'],
  'ops-stations': ['super_admin', 'operations_admin', 'finance_admin'],
  'ops-hazards': ['super_admin', 'operations_admin'],
  'ops-swaps': ['super_admin', 'operations_admin', 'finance_admin'],
  'ops-incidents': ['super_admin', 'operations_admin'],
  'ops-service': ['super_admin', 'operations_admin'],
  'ops-geofences': ['super_admin', 'operations_admin'],
  'ops-settings': ['super_admin', 'finance_admin'],
  settings: SUPER,
  integrations: SUPER,
  // Identity and company checks with Mono: charged, and show personal details.
  lookup: SUPER,
} as const satisfies Record<string, readonly StaffRole[]>;

export type AdminSection = keyof typeof SECTION_ACCESS;

export const isStaffRole = (r: string | null | undefined): r is StaffRole => !!r && (STAFF_ROLES as string[]).includes(r);

/** Who may reset a customer's KYC or delete their account. */
export const ACCOUNT_ACTION_ROLES: StaffRole[] = ['super_admin', 'operations_admin'];

export function canSee(role: string | null | undefined, section: AdminSection): boolean {
  return isStaffRole(role) && (SECTION_ACCESS[section] as readonly StaffRole[]).includes(role);
}
