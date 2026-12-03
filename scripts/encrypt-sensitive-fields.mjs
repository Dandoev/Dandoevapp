#!/usr/bin/env node
// ============================================================
// One-off migration: encrypt BVN, NIN and bank account numbers that were
// stored in plain text before field encryption was added.
//
//   Dry run (default — changes nothing, shows what would change):
//     node scripts/encrypt-sensitive-fields.mjs
//   Apply:
//     node scripts/encrypt-sensitive-fields.mjs --apply
//
// Requires DATABASE_URL and FIELD_ENCRYPTION_KEY (the same key the app uses).
// Back up the database first. Safe to re-run: already-encrypted values are skipped.
//
// The encryption format must stay identical to src/lib/field-encryption.ts:
//   "enc:v1:<iv>:<authTag>:<ciphertext>" — AES-256-GCM, 12-byte IV, base64 parts.
// ============================================================
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const PREFIX = 'enc:v1:';
const FIELDS = ['bvn', 'ninNumber', 'bankAccountNumber'];
const BATCH_SIZE = 200;
const APPLY = process.argv.includes('--apply');

// ---- Load .env / .env.local when run locally (Render provides env vars directly) ----
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
for (const file of ['.env.local', '.env']) {
  const p = path.join(root, file);
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*["']?(.*?)["']?\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}

function fail(message) {
  console.error(`\n✖ ${message}\n`);
  process.exit(1);
}

if (!process.env.DATABASE_URL) fail('DATABASE_URL is not set.');
if (!process.env.FIELD_ENCRYPTION_KEY) fail('FIELD_ENCRYPTION_KEY is not set. Use the same key as the running app.');

const KEY = Buffer.from(process.env.FIELD_ENCRYPTION_KEY, 'base64');
if (KEY.length !== 32) fail('FIELD_ENCRYPTION_KEY must be 32 bytes, base64-encoded.');

const isEncrypted = (v) => typeof v === 'string' && v.startsWith(PREFIX);

function encrypt(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', KEY, iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return `${PREFIX}${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${data.toString('base64')}`;
}

function decrypt(value) {
  const [iv, tag, data] = value.slice(PREFIX.length).split(':');
  const decipher = crypto.createDecipheriv('aes-256-gcm', KEY, Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
}

const mask = (v) => (v.length > 4 ? `${'•'.repeat(v.length - 4)}${v.slice(-4)}` : '••••');

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

async function main() {
  console.log(`\nEncrypting sensitive user fields — ${APPLY ? 'APPLY MODE (writing changes)' : 'DRY RUN (no changes)'}\n`);

  // Users with at least one field still in plain text.
  const where = {
    OR: FIELDS.map((f) => ({ AND: [{ [f]: { not: null } }, { NOT: { [f]: { startsWith: PREFIX } } }] })),
  };

  const total = await prisma.user.count({ where });
  console.log(`Users with plain-text values: ${total}`);
  if (total === 0) return;

  const counts = Object.fromEntries(FIELDS.map((f) => [f, 0]));
  let usersUpdated = 0;
  let cursor;

  for (;;) {
    const users = await prisma.user.findMany({
      where,
      select: { id: true, bvn: true, ninNumber: true, bankAccountNumber: true },
      orderBy: { id: 'asc' },
      take: BATCH_SIZE,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    });
    if (users.length === 0) break;

    for (const user of users) {
      const data = {};
      for (const field of FIELDS) {
        const value = user[field];
        if (!value || isEncrypted(value)) continue;
        const encrypted = encrypt(value);
        // Never write a value we can't read back.
        if (decrypt(encrypted) !== value) fail(`Round-trip check failed for user ${user.id} field ${field}. Nothing more was written.`);
        data[field] = encrypted;
        counts[field]++;
        if (!APPLY) console.log(`  would encrypt ${field.padEnd(17)} user ${user.id}  (${mask(value)})`);
      }
      if (APPLY && Object.keys(data).length > 0) {
        await prisma.user.update({ where: { id: user.id }, data });
        usersUpdated++;
      }
    }

    cursor = users[users.length - 1].id;
    if (APPLY) console.log(`  …${usersUpdated}/${total} users updated`);
  }

  console.log('\nSummary');
  for (const f of FIELDS) console.log(`  ${f.padEnd(17)} ${counts[f]}`);
  console.log(APPLY ? `\n✔ Done. ${usersUpdated} users updated.` : '\nDry run only. Re-run with --apply to write these changes.');
}

main()
  .catch((error) => {
    console.error('\n✖ Migration failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
