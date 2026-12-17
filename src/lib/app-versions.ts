// Which app builds are current (Admin → Integrations → App updates). When the app opens it
// compares its own build number with these:
//   older than "latest"  → "A new version is available" (Update / Later)
//   older than "minimum" → "Please update to continue" (can't be skipped)
// Build numbers are the store's: Android version code (55, 56…), iPhone build (59, 60…).
import { z } from 'zod';
import prisma from './prisma';

const KEY = 'app_versions';

const platform = z.object({
  latest: z.number().int().min(0).max(1_000_000),
  minimum: z.number().int().min(0).max(1_000_000),
  storeUrl: z.string().url().or(z.literal('')),
});
export const appVersionsSchema = z.object({
  android: platform,
  ios: platform,
  /** Optional line shown under "A new version is available", e.g. what changed. */
  message: z.string().max(300),
});
export type AppVersions = z.infer<typeof appVersionsSchema>;

const DEFAULTS: AppVersions = {
  android: { latest: 0, minimum: 0, storeUrl: process.env.NEXT_PUBLIC_ANDROID_APP_URL || 'https://play.google.com/store/apps/details?id=com.dandoev.mobile' },
  ios: { latest: 0, minimum: 0, storeUrl: process.env.NEXT_PUBLIC_IOS_APP_URL || '' },
  message: '',
};

export async function getAppVersions(): Promise<AppVersions> {
  const row = await prisma.systemConfig.findUnique({ where: { key: KEY } }).catch(() => null);
  if (!row) return DEFAULTS;
  try {
    const v = appVersionsSchema.safeParse(JSON.parse(row.value));
    return v.success ? v.data : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

export async function saveAppVersions(v: AppVersions): Promise<AppVersions> {
  const value = JSON.stringify(appVersionsSchema.parse(v));
  await prisma.systemConfig.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } });
  return v;
}

/** What a phone running `build` on `os` should be told. */
export function updateFor(v: AppVersions, os: 'android' | 'ios', build: number) {
  const p = v[os];
  const update = build > 0 && p.minimum > 0 && build < p.minimum ? 'required'
    : build > 0 && p.latest > 0 && build < p.latest ? 'optional'
    : 'none';
  return { update, latest: p.latest, minimum: p.minimum, storeUrl: p.storeUrl || null, message: v.message || null } as const;
}
