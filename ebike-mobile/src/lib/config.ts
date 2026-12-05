import Constants from 'expo-constants';
import { Platform } from 'react-native';

/**
 * Backend API base URL and public provider configuration.
 *
 * Reads EXPO_PUBLIC_* (standard Expo inlined vars) and falls back to
 * Constants.expoConfig.extra (populated from NEXT_PUBLIC_* / EXPO_PUBLIC_*
 * in app.config.js during build/prebuild) so naming matches the backend .env.
 */
const DEV_API_URL = Platform.OS === 'android' ? 'http://10.0.2.2:3000' : 'http://localhost:3000';
const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, string | undefined>;

const configuredUrl = (process.env.EXPO_PUBLIC_API_URL || extra.apiUrl || '').trim();

export const API_BASE = (configuredUrl || (__DEV__ ? DEV_API_URL : '')).replace(/\/+$/, '');
export const PAYSTACK_PUBLIC_KEY = (
  process.env.EXPO_PUBLIC_PAYSTACK_PUBLIC_KEY ||
  extra.paystackPublicKey ||
  ''
).trim();
export const MONO_PUBLIC_KEY = (
  process.env.EXPO_PUBLIC_MONO_PUBLIC_KEY ||
  extra.monoPublicKey ||
  ''
).trim();
export const MONO_ENVIRONMENT = (
  process.env.EXPO_PUBLIC_MONO_ENVIRONMENT ||
  extra.monoEnvironment ||
  'live'
).trim();

if (!API_BASE) {
  console.error('EXPO_PUBLIC_API_URL (or NEXT_PUBLIC_APP_URL) is not set — API requests will fail in this build.');
}

export function apiUrl(path: string): string {
  return `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
}
