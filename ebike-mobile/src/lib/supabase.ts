import 'react-native-url-polyfill/auto';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { createClient } from '@supabase/supabase-js';

const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, string | undefined>;

// Reads EXPO_PUBLIC_* (Expo inlined) or Constants.expoConfig.extra (mapped from NEXT_PUBLIC_* in app.config.js)
const supabaseUrl =
  (process.env.EXPO_PUBLIC_SUPABASE_URL || extra.supabaseUrl || '').trim() ||
  'https://your-project.supabase.co';
const supabaseAnonKey =
  (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || extra.supabaseAnonKey || '').trim() ||
  'your-anon-key';

/**
 * Mobile Supabase Client.
 * Handles persistence via AsyncStorage automatically.
 */
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: AsyncStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});
