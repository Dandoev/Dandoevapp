-- Yunku battery-swap cabinets, and swaps started by tapping an NFC card
-- (src/lib/ops/yunku.ts, src/lib/ops/yunku-cabinets.ts, src/lib/ops/swap-engine.ts).
-- Only adds: nothing is changed or removed. Safe to run more than once. Run before deploying the code.
BEGIN;

ALTER TABLE "ops_cabinets" ADD COLUMN IF NOT EXISTS "provider" TEXT NOT NULL DEFAULT 'tower';
ALTER TABLE "ops_batteries" ADD COLUMN IF NOT EXISTS "providerTypeId" INTEGER;
ALTER TABLE "ops_swaps" ADD COLUMN IF NOT EXISTS "via" TEXT NOT NULL DEFAULT 'app';
ALTER TABLE "ops_swaps" ADD COLUMN IF NOT EXISTS "providerRecordId" TEXT;
ALTER TABLE "ops_swaps" ADD COLUMN IF NOT EXISTS "providerResult" INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS "ops_swaps_providerRecordId_key" ON "ops_swaps"("providerRecordId");

COMMIT;
