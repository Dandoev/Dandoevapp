-- Faults riders report on their bike (with photos or videos), and authorised service centres
-- (src/lib/ops/repairs.ts). Only adds two tables. Safe to run more than once. Run before deploying the code.
BEGIN;

CREATE TABLE IF NOT EXISTS "ops_faults" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "bikeUnitId" TEXT NOT NULL,
  "clientKey" TEXT NOT NULL,
  "area" TEXT NOT NULL,
  "part" TEXT,
  "note" TEXT,
  "canRide" BOOLEAN NOT NULL,
  "files" TEXT[] DEFAULT ARRAY[]::TEXT[],
  "status" TEXT NOT NULL DEFAULT 'sent',
  "reply" TEXT,
  "handledBy" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ops_faults_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "ops_faults_clientKey_key" ON "ops_faults"("clientKey");
CREATE INDEX IF NOT EXISTS "ops_faults_bikeUnitId_status_idx" ON "ops_faults"("bikeUnitId", "status");
CREATE INDEX IF NOT EXISTS "ops_faults_status_createdAt_idx" ON "ops_faults"("status", "createdAt");

CREATE TABLE IF NOT EXISTS "ops_service_centres" (
  "id" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "address" TEXT NOT NULL,
  "phone" TEXT,
  "lat" DOUBLE PRECISION NOT NULL,
  "lng" DOUBLE PRECISION NOT NULL,
  "openFrom" TEXT NOT NULL,
  "openTo" TEXT NOT NULL,
  "openDays" INTEGER[],
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ops_service_centres_pkey" PRIMARY KEY ("id")
);

-- Only our server reads these: its role isn't held back by this, Supabase's public key is.
ALTER TABLE "ops_faults" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ops_service_centres" ENABLE ROW LEVEL SECURITY;

COMMIT;
