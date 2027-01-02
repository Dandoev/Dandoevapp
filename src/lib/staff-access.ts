// ============================================================
// Staff roles the super admin can shape (Admin → Settings → Staff & roles).
//
// Every staff member's login carries one of the four built-in roles (super_admin, finance_admin,
// compliance_officer, operations_admin): that is the most the server lets them do. On top of it,
// the super admin decides which dashboard sections each role sees, and can create more roles
// ("Customer care", "Store manager"…), each built on one of the built-in ones ("permission level").
// A section taken away from a role is hidden AND its admin APIs refuse that role (see API_SECTIONS).
//
// Kept as one JSON setting (integration_settings, encrypted like the rest): no table needed.
// The super admin always sees everything and can't be narrowed, so nobody can lock themselves out.
// ============================================================
import { getSetting, saveSetting } from './integration-settings';
import { SECTION_ACCESS, STAFF_ROLES, ROLE_LABEL, isStaffRole, type AdminSection, type StaffRole } from './admin-access';

const SETTING = 'STAFF_ACCESS_CONFIG';
export const ALL_SECTIONS = Object.keys(SECTION_ACCESS) as AdminSection[];

export interface RoleDef {
  key: string;
  name: string;
  description: string;
  /** The built-in role whose server permissions this role has. A built-in role is its own base. */
  base: StaffRole;
  sections: AdminSection[];
  builtIn: boolean;
}

interface Stored {
  roles?: Record<string, Partial<RoleDef>>;
  /** userId → custom role key (only for people on a custom role). */
  members?: Record<string, string>;
}

export const DEFAULT_DESCRIPTIONS: Record<StaffRole, string> = {
  super_admin: 'Runs DandoEv: everything in the dashboard, including staff, roles, settings and integration keys.',
  finance_admin: 'Money: payments, bank accounts, reconciliation, defaults, reports and loan settings; approves applications.',
  compliance_officer: 'Checks people: identity (KYC), riders, account deletions and the audit log.',
  operations_admin: 'Logistics: bikes and stock, riders, the fleet map, sales and customer accounts.',
};

/** What a built-in role sees out of the box. */
export const defaultSectionsFor = (role: StaffRole): AdminSection[] =>
  ALL_SECTIONS.filter((s) => (SECTION_ACCESS[s] as readonly StaffRole[]).includes(role));

const clean = (list: unknown, ceiling: AdminSection[]): AdminSection[] =>
  Array.isArray(list) ? ALL_SECTIONS.filter((s) => list.includes(s) && ceiling.includes(s)) : ceiling;

async function readStored(): Promise<Stored> {
  try {
    const raw = await getSetting(SETTING);
    return raw ? (JSON.parse(raw) as Stored) : {};
  } catch {
    return {};
  }
}

/** All roles, built-in first, with the sections they see now. */
export async function listRoles(): Promise<RoleDef[]> {
  const stored = (await readStored()).roles ?? {};
  const builtIn = STAFF_ROLES.map((key): RoleDef => {
    const s = stored[key] ?? {};
    const ceiling = defaultSectionsFor(key);
    return {
      key, base: key, builtIn: true,
      name: s.name?.trim() || ROLE_LABEL[key],
      description: s.description?.trim() || DEFAULT_DESCRIPTIONS[key],
      // The super admin always sees everything.
      sections: key === 'super_admin' ? ALL_SECTIONS : clean(s.sections, ceiling),
    };
  });
  const custom = Object.entries(stored)
    .filter(([key, s]) => !isStaffRole(key) && s && isStaffRole(s.base) && s.base !== 'super_admin')
    .map(([key, s]): RoleDef => ({
      key, base: s.base as StaffRole, builtIn: false,
      name: s.name?.trim() || key,
      description: s.description?.trim() || '',
      sections: clean(s.sections, defaultSectionsFor(s.base as StaffRole)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...builtIn, ...custom];
}

export async function membersMap(): Promise<Record<string, string>> {
  return (await readStored()).members ?? {};
}

/** The role a staff member is on (a custom one if they were given one), or null for non-staff. */
export async function roleOf(userId: string, loginRole: string): Promise<RoleDef | null> {
  if (!isStaffRole(loginRole)) return null;
  const [roles, members] = await Promise.all([listRoles(), membersMap()]);
  const customKey = members[userId];
  const custom = customKey ? roles.find((r) => r.key === customKey && r.base === loginRole) : undefined;
  return custom ?? roles.find((r) => r.key === loginRole) ?? null;
}

async function write(next: Stored, adminId: string) {
  await saveSetting(SETTING, JSON.stringify(next), adminId);
}

export class RoleError extends Error {
  constructor(message: string, public readonly status = 400) { super(message); }
}

const slug = (name: string) => `custom_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40)}`;

/** Create or change a role. Built-in roles keep their key and permission level. */
export async function saveRole(
  input: { key?: string; name: string; description?: string; base?: StaffRole; sections: string[] },
  adminId: string
): Promise<RoleDef> {
  const stored = await readStored();
  const roles = { ...(stored.roles ?? {}) };
  const name = input.name.trim();
  if (name.length < 2) throw new RoleError('Give the role a name.');

  let key = input.key;
  let base: StaffRole;
  if (key && isStaffRole(key)) {
    // Built-in: name, description and sections can change (the super admin's sections can't).
    base = key;
  } else {
    if (!input.base || !isStaffRole(input.base) || input.base === 'super_admin') {
      throw new RoleError('Choose the permission level this role builds on (Finance, Compliance or Logistics).');
    }
    base = input.base;
    if (!key) {
      key = slug(name);
      if (key === 'custom_' || roles[key] || isStaffRole(key)) key = `${key}_${Date.now().toString(36)}`;
    } else if (!roles[key]) {
      throw new RoleError('Role not found.', 404);
    }
  }
  const existingNames = (await listRoles()).filter((r) => r.key !== key).map((r) => r.name.toLowerCase());
  if (existingNames.includes(name.toLowerCase())) throw new RoleError('Another role already has that name.', 409);

  const ceiling = defaultSectionsFor(base);
  const sections = key === 'super_admin' ? ALL_SECTIONS : clean(input.sections, ceiling);
  if (!sections.length) throw new RoleError('Tick at least one section this role can see.');

  roles[key] = { name, description: input.description?.trim() ?? '', base, sections };
  await write({ ...stored, roles }, adminId);
  return (await listRoles()).find((r) => r.key === key)!;
}

/** Delete a custom role. Not while anyone is on it. */
export async function deleteRole(key: string, adminId: string): Promise<void> {
  if (isStaffRole(key)) throw new RoleError("Built-in roles can't be deleted; untick their sections instead.");
  const stored = await readStored();
  if (!stored.roles?.[key]) throw new RoleError('Role not found.', 404);
  const inUse = Object.values(stored.members ?? {}).filter((k) => k === key).length;
  if (inUse) throw new RoleError(`${inUse} staff member${inUse === 1 ? ' is' : 's are'} on this role. Move them to another role first.`, 409);
  const roles = { ...stored.roles };
  delete roles[key];
  await write({ ...stored, roles }, adminId);
}

/** Record which custom role someone is on (null = they're on a built-in role, or not staff). */
export async function setMemberRole(userId: string, customKey: string | null, adminId: string): Promise<void> {
  const stored = await readStored();
  const members = { ...(stored.members ?? {}) };
  if (customKey) members[userId] = customKey;
  else if (members[userId]) delete members[userId];
  else return;
  await write({ ...stored, members }, adminId);
}

// ---- Server side: which admin APIs belong to which sections ----
// A request to one of these is refused when the staff member's role sees none of the listed
// sections. APIs shared across the dashboard (customers, photos, KYC…) aren't listed: the
// built-in role checks on each API still apply to them.
const API_SECTIONS: [prefix: string, sections: AdminSection[]][] = [
  ['/api/admin/audit-logs', ['activity']],
  ['/api/admin/sign-in-events', ['activity']],
  ['/api/admin/reconciliation', ['reconciliation']],
  // The charges are set in Loan & Charges Settings (the first match wins, so before /money).
  ['/api/admin/money/fees', ['loan-settings']],
  ['/api/admin/money', ['money']],
  ['/api/admin/compliance', ['compliance']],
  ['/api/admin/reports', ['reports', 'overview']],
  ['/api/admin/deletion-requests', ['deletions']],
  ['/api/admin/deleted-accounts', ['deletions']],
  ['/api/admin/fleet-map', ['fleet']],
  ['/api/admin/location-checkpoints', ['fleet']],
  ['/api/admin/rider-verifications', ['riders']],
  ['/api/admin/rider-platforms', ['riders']],
  ['/api/admin/mono-accounts', ['bank-accounts']],
  ['/api/admin/recovery', ['defaults']],
  ['/api/admin/notifications', ['notifications']],
  ['/api/admin/integrations', ['integrations']],
  ['/api/admin/staff', ['settings']],
  ['/api/admin/lookups', ['lookup']],
  ['/api/admin/loan-settings', ['loan-settings', 'applications']],
  ['/api/admin/system', ['loan-settings']],
  ['/api/admin/receipts', ['sales', 'payments']],
  ['/api/admin/records', ['payments', 'defaults', 'applications']],
  ['/api/admin/repayments', ['payments', 'defaults', 'applications']],
  ['/api/admin/bike-units', ['bikes', 'sales', 'applications', 'fleet']],
  ['/api/admin/ops', ['ops-overview', 'ops-bikes', 'ops-batteries', 'ops-stations', 'ops-hazards', 'ops-swaps', 'ops-incidents', 'ops-service', 'ops-geofences', 'ops-settings']],
  ['/api/admin/loans', ['applications', 'defaults', 'payments', 'sales', 'overview', 'bank-accounts', 'reconciliation']],
];

/** Everyone may ask what they themselves can see. */
const OPEN = ['/api/admin/staff/access'];

/** null = allowed; otherwise why not. */
export async function sectionBlock(path: string, userId: string, loginRole: string): Promise<string | null> {
  if (loginRole === 'super_admin' || !isStaffRole(loginRole)) return null;
  if (OPEN.some((p) => path === p)) return null;
  const match = API_SECTIONS.find(([prefix]) => path === prefix || path.startsWith(`${prefix}/`));
  if (!match) return null;
  const role = await roleOf(userId, loginRole);
  if (!role) return null;
  return match[1].some((s) => role.sections.includes(s)) ? null : `Your role (${role.name}) doesn't have access to this part of the dashboard.`;
}
