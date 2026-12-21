-- Optional middle name, as on the NIN slip. Additive and safe to run more than once; nothing is dropped.
-- Run this BEFORE deploying the code that uses it.
BEGIN;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "middleName" TEXT;
COMMIT;
