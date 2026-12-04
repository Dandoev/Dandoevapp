// ============================================================
// Integration keys managed from Admin → Integrations
//
// Each provider key can be set in the dashboard (stored encrypted in the database)
// or as a server environment variable. The dashboard value wins; when it is
// removed, the environment variable is used again.
//
// Keys the app needs before it can read the database — DATABASE_URL, Supabase keys
// and FIELD_ENCRYPTION_KEY itself — can only be set as environment variables.
// ============================================================
import prisma from './prisma';
import { encryptField, decryptField } from './field-encryption';

export interface IntegrationKeyDef {
  key: string;
  label: string;
  /** Secrets are never shown again after saving, only their last 4 characters. */
  secret: boolean;
  description?: string;
  options?: string[];
  pattern?: RegExp;
}

export interface IntegrationDef {
  provider: string;
  purpose: string;
  keys: IntegrationKeyDef[];
}

export const INTEGRATIONS: IntegrationDef[] = [
  {
    provider: 'Mono',
    purpose: 'Level 1 BVN verification and bank statements',
    keys: [
      { key: 'MONO_SECRET_KEY', label: 'Secret key', secret: true, description: 'From the Mono dashboard (use the Lookup app key for BVN checks).' },
      { key: 'MONO_WEBHOOK_SECRET', label: 'Webhook secret', secret: true },
    ],
  },
  {
    provider: 'Smile ID',
    purpose: 'Level 2 NIN check and selfie face match',
    keys: [
      { key: 'SMILE_ID_PARTNER_ID', label: 'Partner ID', secret: false, pattern: /^\d+$/ },
      { key: 'SMILE_ID_API_KEY', label: 'API key', secret: true, description: 'Several keys can be separated by commas while rotating.' },
      { key: 'SMILE_ID_ENVIRONMENT', label: 'Environment', secret: false, options: ['sandbox', 'production'] },
    ],
  },
  {
    provider: 'Bytid',
    purpose: 'Level 2 live selfie + NIN face match (while Smile ID is not set up) and Level 3 address check from the phone',
    keys: [
      { key: 'BYTID_API_KEY', label: 'API key', secret: true, pattern: /^uvk_(test|live)_/, description: 'uvk_test_… is the sandbox, uvk_live_… is live (billed). The key alone decides which.' },
      { key: 'BYTID_WEBHOOK_SECRET', label: 'Webhook signing secret', secret: true, pattern: /^whsec_/, description: 'From the Bytid dashboard webhook endpoint for /api/webhooks/bytid. Finishes checks if a customer closes the page.' },
    ],
  },
  {
    provider: 'Push notifications',
    purpose: 'Sends notifications straight to iPhones (Apple APNs) and Android phones (Firebase), no Expo account needed',
    keys: [
      { key: 'APNS_KEY_ID', label: 'Apple push key ID', secret: false, pattern: /^[A-Z0-9]{10}$/, description: 'developer.apple.com → Keys → your key with Apple Push Notifications service (10 characters).' },
      { key: 'APNS_TEAM_ID', label: 'Apple Team ID', secret: false, pattern: /^[A-Z0-9]{10}$/, description: 'Top right of developer.apple.com (e.g. 566749CD53).' },
      { key: 'APNS_PRIVATE_KEY', label: 'Apple push key (.p8)', secret: true, pattern: /BEGIN PRIVATE KEY|^[A-Za-z0-9+/=s]{100,}$/, description: 'Open the AuthKey_….p8 file in Notepad and paste all of it.' },
      { key: 'APNS_BUNDLE_ID', label: 'iOS bundle ID', secret: false, description: 'Defaults to com.dandoev.mobile.' },
      { key: 'FCM_SERVICE_ACCOUNT_JSON', label: 'Firebase service account (JSON)', secret: true, pattern: /"private_key"/, description: 'Firebase → Project settings → Service accounts → Generate new private key. Paste the whole file.' },
    ],
  },
  {
    provider: 'Paystack',
    purpose: 'Card payments, direct debits and payment webhooks',
    keys: [{ key: 'PAYSTACK_SECRET_KEY', label: 'Secret key', secret: true, pattern: /^sk_(test|live)_/ }],
  },
  {
    provider: 'Termii',
    purpose: 'SMS and WhatsApp messages',
    keys: [
      { key: 'TERMII_API_KEY', label: 'API key', secret: true },
      { key: 'TERMII_SENDER_ID', label: 'Sender ID', secret: false, pattern: /^[A-Za-z0-9 ]{3,11}$/ },
    ],
  },
  {
    provider: 'Resend',
    purpose: 'Email notifications',
    keys: [
      { key: 'RESEND_API_KEY', label: 'API key', secret: true, pattern: /^re_/ },
      { key: 'RESEND_FROM_EMAIL', label: 'From address', secret: false, pattern: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
    ],
  },
  {
    provider: 'Google Maps',
    purpose: 'Admin Fleet Map and checking application location against the stated address',
    keys: [
      {
        key: 'GOOGLE_GEOCODING_API_KEY',
        label: 'Server key (Geocoding API)',
        secret: true,
        description: 'Used by the server to place customer addresses on the map. Optional — falls back to the browser key. Enable the Geocoding API for it.',
      },
      {
        key: 'NEXT_PUBLIC_GOOGLE_MAPS_API_KEY',
        label: 'Browser API key',
        secret: false,
        description: 'Visible to admin browsers by design. Restrict it to your admin domain in Google Cloud.',
      },
    ],
  },
  {
    provider: 'IPinfo',
    purpose: 'Approximate location of sign-ins',
    keys: [{ key: 'IPINFO_TOKEN', label: 'Access token', secret: true }],
  },
];

const KEY_DEFS = new Map(INTEGRATIONS.flatMap((i) => i.keys.map((k) => [k.key, k] as const)));

export function isManagedKey(key: string): boolean {
  return KEY_DEFS.has(key);
}

export function keyDef(key: string): IntegrationKeyDef | undefined {
  return KEY_DEFS.get(key);
}

// ---- Reading (cached briefly so every request doesn't hit the database) ----

const CACHE_MS = 60_000;
let cache: { at: number; values: Map<string, string> } | null = null;

async function loadDbValues(): Promise<Map<string, string>> {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.values;
  const values = new Map<string, string>();
  try {
    const rows = await prisma.integrationSetting.findMany();
    for (const row of rows) {
      try {
        values.set(row.key, decryptField(row.valueEncrypted));
      } catch {
        // Unreadable (e.g. encryption key changed) — fall back to the environment variable.
      }
    }
  } catch {
    // Database unavailable or table not created yet — environment variables still work.
  }
  cache = { at: Date.now(), values };
  return values;
}

/** A provider setting: dashboard value first, then the environment variable. */
export async function getSetting(key: string): Promise<string | undefined> {
  const db = await loadDbValues();
  const value = db.get(key) ?? process.env[key];
  return value?.trim() || undefined;
}

export function clearSettingsCache(): void {
  cache = null;
}

// ---- Admin management ----

export function maskValue(value: string, secret: boolean): string {
  if (!secret) return value;
  return value.length <= 4 ? '••••' : `••••${value.slice(-4)}`;
}

export async function listSettingsForAdmin() {
  const rows = await prisma.integrationSetting.findMany();
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const db = await loadDbValues();

  return INTEGRATIONS.map((integration) => ({
    provider: integration.provider,
    purpose: integration.purpose,
    keys: integration.keys.map((def) => {
      const row = byKey.get(def.key);
      const dbValue = db.get(def.key);
      const envValue = process.env[def.key]?.trim();
      const source = dbValue ? 'dashboard' : envValue ? 'environment' : row ? 'unreadable' : 'missing';
      const value = dbValue ?? envValue;
      return {
        key: def.key,
        label: def.label,
        secret: def.secret,
        description: def.description ?? null,
        options: def.options ?? null,
        source,
        preview: value ? maskValue(value, def.secret) : null,
        updatedAt: row?.updatedAt.toISOString() ?? null,
        updatedBy: row?.updatedBy ?? null,
      };
    }),
  }));
}

export async function saveSetting(key: string, value: string, adminId: string): Promise<void> {
  await prisma.integrationSetting.upsert({
    where: { key },
    create: { key, valueEncrypted: encryptField(value), updatedBy: adminId },
    update: { valueEncrypted: encryptField(value), updatedBy: adminId },
  });
  clearSettingsCache();
}

export async function removeSetting(key: string): Promise<void> {
  await prisma.integrationSetting.deleteMany({ where: { key } });
  clearSettingsCache();
}
