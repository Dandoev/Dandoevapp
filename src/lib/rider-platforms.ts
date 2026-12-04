// ============================================================
// Rider companies ("I ride for …"). Admins add, rename, hide and reorder them in
// Admin → Rider Verification. This starting list is only added when there are none.
// ============================================================
import prisma from './prisma';

export const DEFAULT_RIDER_PLATFORMS: { name: string; slug: string }[] = [
  { name: 'Chowdeck', slug: 'chowdeck' },
  { name: 'Glovo', slug: 'glovo' },
  { name: 'Bolt Food', slug: 'bolt-food' },
  { name: 'Bolt', slug: 'bolt' },
  { name: 'Uber', slug: 'uber' },
  { name: 'inDrive', slug: 'indrive' },
  { name: 'Gokada', slug: 'gokada' },
  { name: 'Kwik', slug: 'kwik' },
  { name: 'Other delivery company', slug: 'other' },
];

const INSTRUCTIONS =
  'Open your rider app. Take a screenshot of your profile (your name and photo), and one of your earnings or trips page.';

let seeded = false;

/** Add the starting list once, if the admins haven't set any up. */
export async function ensureDefaultRiderPlatforms(): Promise<void> {
  if (seeded) return;
  const count = await prisma.riderPlatform.count();
  if (count === 0) {
    await prisma.riderPlatform.createMany({
      data: DEFAULT_RIDER_PLATFORMS.map((p, i) => ({ ...p, sortOrder: i * 10, instructions: INSTRUCTIONS })),
      skipDuplicates: true,
    });
  }
  seeded = true;
}
