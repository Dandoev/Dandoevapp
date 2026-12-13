import { createHash } from 'crypto';
import { createClient, type SupabaseClient, type SupabaseClientOptions } from '@supabase/supabase-js';

/** A key that only has public (anon / publishable) access: these can't bypass row-level security. */
function isPublicKey(key: string): boolean {
  if (key.startsWith('sb_publishable_')) return true;
  try {
    const role = JSON.parse(Buffer.from(key.split('.')[1] ?? '', 'base64url').toString('utf8')).role;
    return role === 'anon';
  } catch {
    return false;
  }
}

/**
 * The server's own key. If SUPABASE_SERVICE_ROLE_KEY holds a public key by mistake, use
 * SUPABASE_SECRET_KEY instead when it is set (uploads would otherwise fail with
 * "new row violates row-level security policy").
 */
function serverKey(): string {
  const role = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  const secret = process.env.SUPABASE_SECRET_KEY?.trim() || '';
  if (role && isPublicKey(role)) {
    console.error('SUPABASE_SERVICE_ROLE_KEY is a public (anon) key, not the service-role key.' + (secret ? ' Using SUPABASE_SECRET_KEY.' : ' Uploads to private storage will fail.'));
    return secret || role;
  }
  return role || secret;
}

function createLazyClient(
  keyEnv: 'NEXT_PUBLIC_SUPABASE_ANON_KEY' | 'SUPABASE_SERVICE_ROLE_KEY',
  options?: SupabaseClientOptions<'public'>
): SupabaseClient {
  let instance: SupabaseClient | null = null;
  const getInstance = () => {
    if (!instance) {
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
      const key = keyEnv === 'SUPABASE_SERVICE_ROLE_KEY' ? serverKey() : process.env[keyEnv] || '';
      instance = createClient(url, key, options);
    }
    return instance;
  };
  return new Proxy({} as SupabaseClient, {
    get(_target, prop) {
      const client = getInstance();
      const value = Reflect.get(client, prop, client);
      return typeof value === 'function' ? value.bind(client) : value;
    },
  });
}

/**
 * Shared Supabase client for Client components and lightweight Server usage.
 * Restricted by RLS (Row Level Security) policies defined in your dashboard.
 */
export const supabase = createLazyClient('NEXT_PUBLIC_SUPABASE_ANON_KEY');

/**
 * Service Role client for bypass RLS in secure server-side routes (Admin/Workers).
 * USE WITH CAUTION: This client has full admin access to your DB.
 */
export const supabaseAdmin = createLazyClient('SUPABASE_SERVICE_ROLE_KEY', {
  auth: {
    autoRefreshToken: false,
    persistSession: false,
  },
});

/** What kind of key a value is, and which project it is for (nothing secret). */
function describeKey(key: string): { kind: string; project: string | null; issued?: string } {
  if (!key) return { kind: 'not set', project: null };
  if (key.startsWith('sb_secret_')) return { kind: 'secret (sb_secret_…): correct for the server', project: null };
  if (key.startsWith('sb_publishable_')) return { kind: 'publishable (sb_publishable_…): PUBLIC key, wrong here', project: null };
  try {
    const p = JSON.parse(Buffer.from(key.split('.')[1] ?? '', 'base64url').toString('utf8'));
    const kind = p.role === 'service_role' ? 'service_role: correct for the server' : p.role === 'anon' ? 'anon: PUBLIC key, wrong here' : `role "${p.role}"`;
    return { kind, project: typeof p.ref === 'string' ? p.ref : null, issued: typeof p.iat === 'number' ? new Date(p.iat * 1000).toISOString().slice(0, 10) : undefined };
  } catch {
    return { kind: 'not a Supabase key (check for quotes or extra characters)', project: null };
  }
}

/** For the admin storage check: which keys the server has, without revealing them. */
export function describeServerKeys() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
  const urlProject = /^https:\/\/([a-z0-9]+)\.supabase\.co/i.exec(url)?.[1] ?? null;
  const row = (name: string) => {
    const raw = process.env[name] || '';
    const d = describeKey(raw.trim());
    return {
      setting: name,
      kind: d.kind,
      issued: d.issued ?? null,
      // First characters of a one-way hash: shows whether two places hold the same key, reveals nothing.
      fingerprint: raw.trim() ? createHash('sha256').update(raw.trim()).digest('hex').slice(0, 12) : null,
      length: raw.trim().length,
      sameProjectAsUrl: d.project && urlProject ? d.project === urlProject : null,
      hasQuotesOrSpaces: raw !== raw.trim() || /^["']|["']$/.test(raw.trim()),
    };
  };
  const used = serverKey();
  return {
    supabaseUrlProject: urlProject,
    keys: [row('SUPABASE_SERVICE_ROLE_KEY'), row('SUPABASE_SECRET_KEY'), row('NEXT_PUBLIC_SUPABASE_ANON_KEY')],
    serverUses: used && used === (process.env.SUPABASE_SECRET_KEY || '').trim() && used !== (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim() ? 'SUPABASE_SECRET_KEY' : 'SUPABASE_SERVICE_ROLE_KEY',
  };
}

/**
 * A new client for signing someone in or refreshing their session. Never use supabaseAdmin
 * for that: the session would stay on the shared admin client, and every storage call after
 * it would run as that user (uploads then fail with "row-level security").
 */
export function freshAuthClient(): SupabaseClient {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL || '', process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '', {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
