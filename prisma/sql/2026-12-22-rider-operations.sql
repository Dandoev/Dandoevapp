-- Rider operations: bikes' IoT devices and commands, rider app sessions and sign-in codes,
-- batteries and custody, swap cabinets, doors and commands, swaps, road reports, rider alerts,
-- trips, incidents, settings and geofences. New tables only: nothing existing is changed.
-- Safe to run more than once.
BEGIN;
-- CreateTable
CREATE TABLE IF NOT EXISTS "ops_devices" (
    "id" TEXT NOT NULL,
    "imei" TEXT NOT NULL,
    "bikeUnitId" TEXT,
    "iccid" TEXT,
    "bleMac" TEXT,
    "firmware" TEXT,
    "online" BOOLEAN NOT NULL DEFAULT false,
    "connectedAt" TIMESTAMP(3),
    "lastSeenAt" TIMESTAMP(3),
    "locked" BOOLEAN,
    "chargePercent" INTEGER,
    "charging" BOOLEAN,
    "speedKmh" DOUBLE PRECISION,
    "mode" INTEGER,
    "odometerKm" DOUBLE PRECISION,
    "tripKm" DOUBLE PRECISION,
    "batteryVolts" DOUBLE PRECISION,
    "iotVolts" DOUBLE PRECISION,
    "signal" INTEGER,
    "lat" DOUBLE PRECISION,
    "lng" DOUBLE PRECISION,
    "fixAt" TIMESTAMP(3),
    "satellites" INTEGER,
    "hdop" DOUBLE PRECISION,
    "lastFault" INTEGER,
    "lastAlarm" INTEGER,
    "lastAlarmAt" TIMESTAMP(3),
    "speedLimits" JSONB,
    "stoppedSince" TIMESTAMP(3),
    "zones" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ops_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ops_device_commands" (
    "id" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'requested',
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "requestedBy" TEXT NOT NULL,
    "opKey" INTEGER,
    "result" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "ops_device_commands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ops_rider_sessions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "bikeUnitId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "ops_rider_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ops_rider_otps" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "bikeUnitId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_rider_otps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ops_batteries" (
    "id" TEXT NOT NULL,
    "serial" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'unknown',
    "bikeUnitId" TEXT,
    "cabinetId" TEXT,
    "door" INTEGER,
    "soc" INTEGER,
    "soh" INTEGER,
    "cycles" INTEGER,
    "remainingAh" DOUBLE PRECISION,
    "packVolts" DOUBLE PRECISION,
    "currentA" DOUBLE PRECISION,
    "tempCell" INTEGER,
    "tempBoard" INTEGER,
    "tempAmbient" INTEGER,
    "cellVolts" JSONB,
    "flags" JSONB,
    "lastReadingAt" TIMESTAMP(3),
    "quarantineReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ops_batteries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ops_battery_events" (
    "id" TEXT NOT NULL,
    "batteryId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fromPlace" TEXT,
    "toPlace" TEXT,
    "source" TEXT NOT NULL,
    "details" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_battery_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ops_cabinets" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "openFrom" TEXT NOT NULL DEFAULT '06:00',
    "openTo" TEXT NOT NULL DEFAULT '22:00',
    "doors" INTEGER NOT NULL DEFAULT 12,
    "online" BOOLEAN NOT NULL DEFAULT false,
    "lastSeenAt" TIMESTAMP(3),
    "status" INTEGER,
    "maintenance" BOOLEAN NOT NULL DEFAULT false,
    "simulated" BOOLEAN NOT NULL DEFAULT false,
    "imsi" TEXT,
    "hardVersion" TEXT,
    "softVersion" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ops_cabinets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ops_cabinet_doors" (
    "id" TEXT NOT NULL,
    "cabinetId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "state" INTEGER NOT NULL DEFAULT 2,
    "batterySerial" TEXT,
    "open" BOOLEAN NOT NULL DEFAULT false,
    "outOfService" BOOLEAN NOT NULL DEFAULT false,
    "attrs" JSONB,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ops_cabinet_doors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ops_swaps" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "bikeUnitId" TEXT NOT NULL,
    "cabinetId" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "returnDoor" INTEGER NOT NULL,
    "collectDoor" INTEGER,
    "returnedSerial" TEXT,
    "returnedSoc" INTEGER,
    "issuedSerial" TEXT,
    "issuedSoc" INTEGER,
    "price" DECIMAL(15,2),
    "charged" BOOLEAN NOT NULL DEFAULT false,
    "paymentStatus" TEXT NOT NULL DEFAULT 'pending',
    "ledgerGroupId" TEXT,
    "failureReason" TEXT,
    "stepAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ops_swaps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ops_hazards" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "note" TEXT,
    "hasPhoto" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'review',
    "radiusM" INTEGER,
    "expiresAt" TIMESTAMP(3),
    "reach" INTEGER,
    "mergedInto" TEXT,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_hazards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ops_rider_alerts" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "action" TEXT,
    "hazardId" TEXT,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_rider_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ops_trips" (
    "id" TEXT NOT NULL,
    "bikeUnitId" TEXT NOT NULL,
    "userId" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),
    "km" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "minutes" INTEGER NOT NULL DEFAULT 0,
    "fromLabel" TEXT,
    "toLabel" TEXT,
    "startOdoKm" DOUBLE PRECISION,

    CONSTRAINT "ops_trips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ops_incidents" (
    "id" TEXT NOT NULL,
    "severity" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "details" TEXT,
    "assetType" TEXT,
    "assetId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "assignee" TEXT,
    "dueAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "closedBy" TEXT,

    CONSTRAINT "ops_incidents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ops_settings" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ops_settings_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ops_cabinet_commands" (
    "id" TEXT NOT NULL,
    "cabinetId" TEXT NOT NULL,
    "door" INTEGER NOT NULL,
    "action" TEXT NOT NULL DEFAULT 'open',
    "purpose" TEXT NOT NULL,
    "swapId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "reason" TEXT,
    "requestedBy" TEXT NOT NULL,
    "result" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sentAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "ops_cabinet_commands_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ops_geofences" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'keep_in',
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "radiusM" INTEGER NOT NULL,
    "bikeUnitIds" JSONB,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ops_geofences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "ops_geofence_events" (
    "id" TEXT NOT NULL,
    "geofenceId" TEXT NOT NULL,
    "bikeUnitId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ops_geofence_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ops_devices_imei_key" ON "ops_devices"("imei");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ops_devices_bikeUnitId_key" ON "ops_devices"("bikeUnitId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ops_device_commands_deviceId_status_idx" ON "ops_device_commands"("deviceId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ops_device_commands_status_idx" ON "ops_device_commands"("status");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ops_rider_sessions_tokenHash_key" ON "ops_rider_sessions"("tokenHash");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ops_rider_sessions_userId_idx" ON "ops_rider_sessions"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ops_rider_otps_userId_idx" ON "ops_rider_otps"("userId");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ops_batteries_serial_key" ON "ops_batteries"("serial");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ops_batteries_status_idx" ON "ops_batteries"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ops_batteries_cabinetId_idx" ON "ops_batteries"("cabinetId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ops_battery_events_batteryId_at_idx" ON "ops_battery_events"("batteryId", "at");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ops_cabinets_code_key" ON "ops_cabinets"("code");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ops_cabinet_doors_cabinetId_number_key" ON "ops_cabinet_doors"("cabinetId", "number");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ops_swaps_number_key" ON "ops_swaps"("number");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ops_swaps_idempotencyKey_key" ON "ops_swaps"("idempotencyKey");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ops_swaps_userId_startedAt_idx" ON "ops_swaps"("userId", "startedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ops_swaps_status_idx" ON "ops_swaps"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ops_hazards_status_createdAt_idx" ON "ops_hazards"("status", "createdAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ops_rider_alerts_userId_createdAt_idx" ON "ops_rider_alerts"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "ops_rider_alerts_userId_hazardId_key" ON "ops_rider_alerts"("userId", "hazardId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ops_trips_bikeUnitId_startedAt_idx" ON "ops_trips"("bikeUnitId", "startedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ops_trips_userId_startedAt_idx" ON "ops_trips"("userId", "startedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ops_incidents_status_severity_idx" ON "ops_incidents"("status", "severity");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ops_cabinet_commands_status_idx" ON "ops_cabinet_commands"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ops_cabinet_commands_cabinetId_status_idx" ON "ops_cabinet_commands"("cabinetId", "status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ops_geofence_events_geofenceId_at_idx" ON "ops_geofence_events"("geofenceId", "at");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "ops_geofence_events_bikeUnitId_at_idx" ON "ops_geofence_events"("bikeUnitId", "at");

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "ops_devices" ADD CONSTRAINT "ops_devices_bikeUnitId_fkey" FOREIGN KEY ("bikeUnitId") REFERENCES "bike_units"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "ops_device_commands" ADD CONSTRAINT "ops_device_commands_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "ops_devices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "ops_cabinet_doors" ADD CONSTRAINT "ops_cabinet_doors_cabinetId_fkey" FOREIGN KEY ("cabinetId") REFERENCES "ops_cabinets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- AddForeignKey
DO $$ BEGIN
  ALTER TABLE "ops_swaps" ADD CONSTRAINT "ops_swaps_cabinetId_fkey" FOREIGN KEY ("cabinetId") REFERENCES "ops_cabinets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

COMMIT;
