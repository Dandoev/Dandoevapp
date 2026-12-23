-- Rider app: emergency contact and emergencies (src/lib/ops/emergency.ts).
-- Safe to run more than once. Run before deploying the code.
BEGIN;

CREATE TABLE IF NOT EXISTS "ops_rider_safety" (
  "userId" TEXT NOT NULL,
  "contactName" TEXT NOT NULL,
  "contactPhone" TEXT NOT NULL,
  "tellOnFall" BOOLEAN NOT NULL DEFAULT true,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ops_rider_safety_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE IF NOT EXISTS "ops_emergencies" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "bikeUnitId" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "lat" DOUBLE PRECISION,
  "lng" DOUBLE PRECISION,
  "contactToldAt" TIMESTAMP(3),
  "adminToldAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closedAt" TIMESTAMP(3),
  CONSTRAINT "ops_emergencies_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ops_emergencies_userId_status_idx" ON "ops_emergencies"("userId", "status");
CREATE INDEX IF NOT EXISTS "ops_emergencies_status_createdAt_idx" ON "ops_emergencies"("status", "createdAt");

COMMIT;
