#!/usr/bin/env node
// ============================================================
// Add a starting list of rider platforms (safe to re-run: existing names are skipped).
//   node scripts/seed-rider-platforms.mjs
// Edit the list below, or manage platforms later in Admin → Rider Verification.
// ============================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const PLATFORMS = [
  { name: 'Bolt', instructions: 'Bolt Driver/Courier app → Profile (name and photo), then Earnings → last 30 days.' },
  { name: 'Uber', instructions: 'Uber Driver app → Account (name and photo), then Earnings → last 30 days.' },
  { name: 'inDrive', instructions: 'inDrive app in driver mode → Profile, then Trip history or Earnings.' },
  { name: 'Glovo', riderIdLabel: 'Courier ID', instructions: 'Glovo Couriers app → Profile (name and photo), then Earnings → last 30 days.' },
  { name: 'Chowdeck', instructions: 'Chowdeck rider app → Profile (name and photo), then Deliveries or Earnings → last 30 days.' },
];

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const file of ['.env.local', '.env']) {
  const p = path.join(root, file);
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*["']?(.*?)["']?\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
if (!process.env.DATABASE_URL) {
  console.error('✖ DATABASE_URL is not set.');
  process.exit(1);
}

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });
const slugify = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

try {
  for (const [i, p] of PLATFORMS.entries()) {
    const exists = await prisma.riderPlatform.findUnique({ where: { name: p.name } });
    if (exists) {
      console.log(`  skip  ${p.name} (already exists)`);
      continue;
    }
    await prisma.riderPlatform.create({ data: { ...p, slug: slugify(p.name), sortOrder: i * 10 } });
    console.log(`  added ${p.name}`);
  }
  console.log('✔ Done.');
} catch (error) {
  console.error('✖ Failed:', error.message);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
