-- One person, one account: one-way fingerprints of each user's BVN / NIN
-- (lib/identity-uniqueness.ts). Additive and safe to run more than once.
BEGIN;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "bvnHash" TEXT;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "ninHash" TEXT;
CREATE INDEX IF NOT EXISTS "users_bvnHash_idx" ON "users" ("bvnHash");
CREATE INDEX IF NOT EXISTS "users_ninHash_idx" ON "users" ("ninHash");
COMMIT;
