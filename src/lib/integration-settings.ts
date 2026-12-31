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
    purpose: 'KYC verification (BVN, NIN lookup, live selfie via Mono Prove until Dojah keys are saved, house address lookup), bank linking, statements, and direct debits set up with Mono',
    keys: [
      { key: 'NEXT_PUBLIC_MONO_ENVIRONMENT', label: 'Environment (live or sandbox)', secret: false, options: ['live', 'sandbox'], description: 'Matches NEXT_PUBLIC_MONO_ENVIRONMENT.' },
      { key: 'MONO_CONNECT_SECRET_KEY', label: 'Connect secret key (live)', secret: true },
      { key: 'MONO_MANDATE_TYPE', label: 'Direct debit type', secret: false, options: ['sweep', 'emandate'], description: 'sweep (default): one mandate also covers the customer’s other BVN-linked accounts; Mono debits another account when the main one is short. emandate: one account only. If Mono refuses sweep, a single-account mandate is used.' },
      { key: 'MONO_CONNECT_WEBHOOK_SECRET', label: 'Connect webhook secret', secret: true },
      { key: 'MONO_LOOKUP_SECRET_KEY', label: 'Lookup secret key (live)', secret: true },
      { key: 'MONO_LOOKUP_WEBHOOK_SECRET', label: 'Lookup webhook secret', secret: true },
      { key: 'MONO_PROVE_SECRET_KEY', label: 'Prove secret key (live)', secret: true },
      { key: 'MONO_PROVE_WEBHOOK_SECRET', label: 'Prove webhook secret', secret: true },
      { key: 'MONO_PAYMENTS_SECRET_KEY', label: 'Payments secret key (live)', secret: true },
      { key: 'MONO_PAYMENTS_WEBHOOK_SECRET', label: 'Payments webhook secret', secret: true },
      { key: 'MONO_SANDBOX_CONNECT_SECRET_KEY', label: 'Connect secret key (sandbox)', secret: true },
      { key: 'MONO_SANDBOX_LOOKUP_SECRET_KEY', label: 'Lookup secret key (sandbox)', secret: true },
      { key: 'MONO_SANDBOX_PROVE_SECRET_KEY', label: 'Prove secret key (sandbox)', secret: true },
      { key: 'MONO_SANDBOX_PAYMENTS_SECRET_KEY', label: 'Payments secret key (sandbox)', secret: true },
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
    keys: [
      { key: 'PAYSTACK_SECRET_KEY', label: 'Secret key', secret: true, pattern: /^sk_(test|live)_/ },
      {
        key: 'DIRECT_DEBIT_PROVIDER',
        label: 'Direct debit for new set-ups',
        secret: false,
        options: ['paystack', 'mono'],
        description: 'paystack (default): new direct debits are set up with Paystack, and a rider can add more than one bank account. mono: new ones go to Mono. Direct debits already set up keep being collected by whoever set them up. Paystack must switch Direct Debit on for the business first (support@paystack.com); until then new set-ups fall back to Mono.',
      },
      {
        key: 'DIRECT_DEBIT_OPAY_KUDA',
        label: 'Direct debit for OPay and Kuda (through Mono)',
        secret: false,
        options: ['off', 'on'],
        description: 'off (default): riders can’t choose OPay or Kuda for a direct debit. on: riders who choose them are sent to Mono, everyone else still goes to Paystack. Needs the Mono Payments key. Turn it on for riders only after a real OPay account has been linked and debited. Direct debits already set up keep being collected if you turn it off.',
      },
    ],
  },
  {
    provider: 'Dojah',
    purpose: 'Selfie + NIN face check. While the App ID or secret key is empty, Mono Prove does it; once both are saved, new checks use Dojah',
    keys: [
      { key: 'DOJAH_APP_ID', label: 'App ID', secret: false, description: 'Dojah dashboard → Developers → Configuration.' },
      { key: 'DOJAH_SECRET_KEY', label: 'Secret key', secret: true, description: 'Dojah dashboard → Developers → Configuration (the live or sandbox key, to match the environment below).' },
      { key: 'DOJAH_ENVIRONMENT', label: 'Environment (live or sandbox)', secret: false, options: ['live', 'sandbox'], description: 'live (default): api.dojah.io. sandbox: sandbox.dojah.io, test data only (NIN 70123456789).' },
      { key: 'DOJAH_SELFIE_THRESHOLD', label: 'Face match pass mark (50–100)', secret: false, pattern: /^(5\d|[6-9]\d|100)$/, description: 'How sure Dojah must be that the selfie is the NIN photo. Default 90 (Dojah’s own default). Lower lets more riders through, with more risk.' },
    ],
  },
  {
    provider: 'Termii',
    purpose: 'SMS and OTP verification codes',
    keys: [
      { key: 'TERMII_API_KEY', label: 'API key', secret: true },
      { key: 'TERMII_BASE_URL', label: 'Base URL', secret: false, description: 'e.g. https://v4.api.termii.com' },
      { key: 'TERMII_SENDER_ID', label: 'Sender ID', secret: false, pattern: /^[A-Za-z0-9 ]{3,11}$/ },
      { key: 'TERMII_OTP_CHANNEL', label: 'OTP channel', secret: false, options: ['dnd', 'generic', 'whatsapp'] },
      { key: 'TERMII_SMS_CHANNEL', label: 'SMS channel', secret: false, options: ['dnd', 'generic', 'whatsapp'] },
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
    provider: 'Yunku swap cabinets',
    purpose: 'Battery swap cabinets: stations, door control, swaps from the Riders app and from NFC cards tapped on a cabinet',
    keys: [
      { key: 'YUNKU_APP_ID', label: 'App ID', secret: false, pattern: /^\d{4,20}$/ },
      { key: 'YUNKU_APP_KEY', label: 'App key', secret: true, pattern: /^\S{16,}$/, description: 'From Yunku with the app ID. Changing it also changes the card-tap address in Operations → Stations: send Yunku the new one.' },
      { key: 'YUNKU_PUBLIC_KEY', label: 'Callback public key (RSA)', secret: false, pattern: /^[A-Za-z0-9+/=\s-]{200,}$/, description: 'Ask Yunku for it. Once saved, updates from Yunku without a valid signature are refused. Until then, each result is checked with Yunku before it is used.' },
      { key: 'YUNKU_BASE_URL', label: 'API address', secret: false, pattern: /^https:\/\/\S+$/, description: 'Only if Yunku gives you a different one. Defaults to https://ebikeleaseapi.gzyunku.net/ebike-lease-api.' },
    ],
  },
  {
    provider: 'IPinfo',
    purpose: 'Approximate location of sign-ins',
    keys: [{ key: 'IPINFO_TOKEN', label: 'Access token', secret: true }],
  },
  {
    provider: 'App store review',
    purpose: 'Lets Apple and Google reviewers sign in to DandoEv Riders without an SMS: one test bike with a fixed code. Off unless both are set. Use a test customer, never a real one, and remove the code once the app is approved',
    keys: [
      { key: 'RIDER_REVIEW_CHASSIS', label: 'Test bike chassis number', secret: false, pattern: /^[A-Za-z0-9 -]{6,40}$/ },
      { key: 'RIDER_REVIEW_CODE', label: 'Fixed 6-digit code', secret: true, pattern: /^\d{6}$/, description: 'Anyone with this code can sign in to the test bike. Give it only to the stores.' },
    ],
  },
  {
    provider: 'Scheduled collection',
    purpose: 'Starts the daily payment collection at the time set in Loan & Charges Settings',
    keys: [{
      key: 'CRON_SECRET',
      label: 'Scheduler secret',
      secret: true,
      description: 'Any random text of 16 characters or more. Put the same value in GitHub: repository → Settings → Secrets and variables → Actions → CRON_SECRET.',
    }],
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

/**
 * The Google Maps key, under the name set in Admin → Integrations or any common name it may
 * have been given on the server (Render): the first one found is used.
 */
export async function googleMapsKey(prefer: 'browser' | 'server' = 'browser'): Promise<string | undefined> {
  const names = [
    ...(prefer === 'server' ? ['GOOGLE_GEOCODING_API_KEY'] : []),
    'NEXT_PUBLIC_GOOGLE_MAPS_API_KEY', 'GOOGLE_MAPS_API_KEY', 'NEXT_PUBLIC_GOOGLE_MAPS_KEY', 'GOOGLE_MAPS_KEY', 'GOOGLE_API_KEY',
    ...(prefer === 'browser' ? ['GOOGLE_GEOCODING_API_KEY'] : []),
  ];
  for (const n of names) {
    const v = await getSetting(n);
    if (v) return v;
  }
  return undefined;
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
