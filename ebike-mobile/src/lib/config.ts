import { Platform } from 'react-native';

/**
 * Backend API base URL.
 *
 * Set EXPO_PUBLIC_API_URL (e.g. in .env or as an EAS environment variable)
 * to your deployed backend, e.g. https://your-service.onrender.com.
 * Local dev servers are only used as a fallback in development builds,
 * never in release builds that reviewers or customers install.
 */
const DEV_API_URL = Platform.OS === 'android' ? 'http://10.0.2.2:3000' : 'http://localhost:3000';

const configuredUrl = process.env.EXPO_PUBLIC_API_URL?.trim();

export const API_BASE = (configuredUrl || (__DEV__ ? DEV_API_URL : '')).replace(/\/+$/, '');

if (!API_BASE) {
  console.error('EXPO_PUBLIC_API_URL is not set — API requests will fail in this build.');
}

export function apiUrl(path: string): string {
  return `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
}
