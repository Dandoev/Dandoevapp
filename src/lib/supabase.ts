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
