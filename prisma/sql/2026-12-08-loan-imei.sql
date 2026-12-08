-- GPS tracker IMEI of the bike allocated to a plan (recorded on approval, optional).
-- Additive and safe to run more than once; nothing is dropped.
BEGIN;
ALTER TABLE "loans" ADD COLUMN IF NOT EXISTS "imeiNumber" TEXT;
COMMIT;
