-- Bike specifications in their own boxes, and area names and battery use for rides
-- (src/lib/bike-specs.ts, src/lib/ops/places.ts, src/lib/ops/trips.ts).
-- Only adds: nothing is changed or removed. Safe to run more than once. Run before deploying the code.
BEGIN;

ALTER TABLE "bikes" ADD COLUMN IF NOT EXISTS "batteryVolts" INTEGER;
ALTER TABLE "bikes" ADD COLUMN IF NOT EXISTS "tyres" TEXT;
ALTER TABLE "bikes" ADD COLUMN IF NOT EXISTS "brakes" TEXT;
ALTER TABLE "bikes" ADD COLUMN IF NOT EXISTS "dashboard" TEXT;
ALTER TABLE "bikes" ADD COLUMN IF NOT EXISTS "maxLoadKg" INTEGER;

ALTER TABLE "ops_trips" ADD COLUMN IF NOT EXISTS "chargeUsed" INTEGER;
ALTER TABLE "ops_trips" ADD COLUMN IF NOT EXISTS "areas" TEXT[] DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "ops_trips" ADD COLUMN IF NOT EXISTS "placedAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "ops_places" (
  "cell" TEXT NOT NULL,
  "name" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ops_places_pkey" PRIMARY KEY ("cell")
);

COMMIT;
