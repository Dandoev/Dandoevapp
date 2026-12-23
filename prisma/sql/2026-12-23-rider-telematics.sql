-- DandoEv Rider telematics: rider lock/unlock, alarm switch and history, stolen reports,
-- NFC cards, auto-lock, ride routes, service bookings and rider checks.
-- Idempotent: safe to run more than once. Run before deploying the code that uses it.
BEGIN;

ALTER TABLE "ops_devices" ADD COLUMN IF NOT EXISTS "speedAt" TIMESTAMP(3);
ALTER TABLE "ops_devices" ADD COLUMN IF NOT EXISTS "lastFaultAt" TIMESTAMP(3);
ALTER TABLE "ops_devices" ADD COLUMN IF NOT EXISTS "lockedBy" TEXT;
ALTER TABLE "ops_devices" ADD COLUMN IF NOT EXISTS "staffHold" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ops_devices" ADD COLUMN IF NOT EXISTS "alarmOn" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "ops_devices" ADD COLUMN IF NOT EXISTS "autoLockMin" INTEGER;
ALTER TABLE "ops_devices" ADD COLUMN IF NOT EXISTS "lostAt" TIMESTAMP(3);

ALTER TABLE "ops_device_commands" ADD COLUMN IF NOT EXISTS "value" INTEGER;
ALTER TABLE "ops_device_commands" ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'staff';

ALTER TABLE "ops_trips" ADD COLUMN IF NOT EXISTS "maxKmh" DOUBLE PRECISION;
ALTER TABLE "ops_trips" ADD COLUMN IF NOT EXISTS "startCharge" INTEGER;
ALTER TABLE "ops_trips" ADD COLUMN IF NOT EXISTS "endCharge" INTEGER;

CREATE TABLE IF NOT EXISTS "ops_trip_points" (
  "id" TEXT NOT NULL,
  "tripId" TEXT NOT NULL,
  "lat" DOUBLE PRECISION NOT NULL,
  "lng" DOUBLE PRECISION NOT NULL,
  "speedKmh" DOUBLE PRECISION,
  "charge" INTEGER,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ops_trip_points_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ops_trip_points_tripId_at_idx" ON "ops_trip_points"("tripId", "at");

CREATE TABLE IF NOT EXISTS "ops_bike_alarms" (
  "id" TEXT NOT NULL,
  "bikeUnitId" TEXT NOT NULL,
  "code" INTEGER NOT NULL,
  "lat" DOUBLE PRECISION,
  "lng" DOUBLE PRECISION,
  "falseAlarm" BOOLEAN NOT NULL DEFAULT false,
  "answeredAt" TIMESTAMP(3),
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ops_bike_alarms_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ops_bike_alarms_bikeUnitId_at_idx" ON "ops_bike_alarms"("bikeUnitId", "at");

CREATE TABLE IF NOT EXISTS "ops_nfc_cards" (
  "id" TEXT NOT NULL,
  "number" TEXT NOT NULL,
  "bikeUnitId" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "addedBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "lastUsedAt" TIMESTAMP(3),
  CONSTRAINT "ops_nfc_cards_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "ops_nfc_cards_number_key" ON "ops_nfc_cards"("number");
CREATE INDEX IF NOT EXISTS "ops_nfc_cards_bikeUnitId_idx" ON "ops_nfc_cards"("bikeUnitId");

CREATE TABLE IF NOT EXISTS "ops_services" (
  "id" TEXT NOT NULL,
  "bikeUnitId" TEXT NOT NULL,
  "userId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'requested',
  "type" TEXT NOT NULL,
  "note" TEXT,
  "preferredOn" TIMESTAMP(3),
  "scheduledAt" TIMESTAMP(3),
  "place" TEXT,
  "odometerKm" DOUBLE PRECISION,
  "workDone" TEXT,
  "cost" DECIMAL(15,2),
  "completedAt" TIMESTAMP(3),
  "createdBy" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ops_services_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ops_services_bikeUnitId_status_idx" ON "ops_services"("bikeUnitId", "status");
CREATE INDEX IF NOT EXISTS "ops_services_status_createdAt_idx" ON "ops_services"("status", "createdAt");

CREATE TABLE IF NOT EXISTS "ops_bike_checks" (
  "id" TEXT NOT NULL,
  "bikeUnitId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "items" JSONB NOT NULL,
  "note" TEXT,
  "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ops_bike_checks_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "ops_bike_checks_bikeUnitId_at_idx" ON "ops_bike_checks"("bikeUnitId", "at");

-- Until today only staff could lock a bike: bikes they have locked stay theirs to unlock.
UPDATE "ops_devices" d SET "staffHold" = true, "lockedBy" = 'staff'
WHERE d."locked" = true AND d."staffHold" = false AND EXISTS (
  SELECT 1 FROM (
    SELECT c."kind", c."source" FROM "ops_device_commands" c
    WHERE c."deviceId" = d."id" AND c."kind" IN ('lock', 'unlock') AND c."status" = 'confirmed'
    ORDER BY c."finishedAt" DESC NULLS LAST LIMIT 1
  ) last WHERE last."kind" = 'lock' AND last."source" = 'staff'
);

-- And locks staff have asked for that the bike hasn't carried out yet.
UPDATE "ops_devices" d SET "staffHold" = true
WHERE d."staffHold" = false AND EXISTS (
  SELECT 1 FROM "ops_device_commands" c
  WHERE c."deviceId" = d."id" AND c."kind" = 'lock' AND c."source" = 'staff'
    AND c."status" IN ('requested', 'waiting_to_stop', 'sent', 'acknowledged')
);

COMMIT;
