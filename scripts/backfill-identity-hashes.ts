// Fill users.bvnHash / users.ninHash (one-way fingerprints) for accounts verified before
// "one BVN / NIN per account" existed, and report accounts that already share a number.
// Usage:  npx tsx --env-file=.env.local scripts/backfill-identity-hashes.ts [--apply]
// Without --apply nothing is written (dry run). Never prints BVNs or NINs.
import prisma from '../src/lib/prisma';
import { decryptField } from '../src/lib/field-encryption';
import { identityHash } from '../src/lib/identity-uniqueness';

const apply = process.argv.includes('--apply');

(async () => {
  const users = await prisma.user.findMany({
    where: { NOT: { email: { endsWith: '@deleted.invalid' } }, OR: [{ bvn: { not: null } }, { ninNumber: { not: null } }] },
    select: { id: true, firstName: true, bvn: true, ninNumber: true, bvnHash: true, ninHash: true },
  });
  const plain = (v: string | null) => { if (!v) return null; try { const d = decryptField(v); return /^\d{11}$/.test(d) ? d : null; } catch { return null; } };

  const byHash = new Map<string, string[]>();
  let updates = 0;
  for (const u of users) {
    const bvn = plain(u.bvn);
    const nin = plain(u.ninNumber);
    const bvnHash = bvn ? identityHash('bvn', bvn) : null;
    const ninHash = nin ? identityHash('nin', nin) : null;
    for (const h of [bvnHash && `bvn:${bvnHash}`, ninHash && `nin:${ninHash}`].filter(Boolean) as string[]) {
      byHash.set(h, [...(byHash.get(h) ?? []), `${u.firstName.slice(0, 1)}*** (${u.id.slice(0, 8)})`]);
    }
    if ((bvnHash && bvnHash !== u.bvnHash) || (ninHash && ninHash !== u.ninHash)) {
      updates++;
      if (apply) await prisma.user.update({ where: { id: u.id }, data: { ...(bvnHash ? { bvnHash } : {}), ...(ninHash ? { ninHash } : {}) } });
    }
  }
  const shared = [...byHash.entries()].filter(([, ids]) => ids.length > 1);
  console.log(`accounts with a BVN or NIN: ${users.length} | fingerprints ${apply ? 'written' : 'to write'}: ${updates}`);
  console.log(`numbers already shared by more than one account: ${shared.length}`);
  for (const [k, ids] of shared) console.log(`  ${k.startsWith('bvn') ? 'BVN' : 'NIN'} shared by: ${ids.join(', ')}`);
  await prisma.$disconnect();
})().catch((e) => { console.error('FAILED', e.message); process.exit(1); });
