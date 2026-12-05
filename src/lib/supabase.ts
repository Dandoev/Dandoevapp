import { createClient, type SupabaseClient, type SupabaseClientOptions } from '@supabase/supabase-js';

function createLazyClient(
  keyEnv: 'NEXT_PUBLIC_SUPABASE_ANON_KEY' | 'SUPABASE_SERVICE_ROLE_KEY',
  options?: SupabaseClientOptions<'public'>
): SupabaseClient {
  let instance: SupabaseClient | null = null;
  const getInstance = () => {
    if (!instance) {
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
      const key =
        process.env[keyEnv] ||
        (keyEnv === 'SUPABASE_SERVICE_ROLE_KEY' ? process.env.SUPABASE_SECRET_KEY || '' : '');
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
