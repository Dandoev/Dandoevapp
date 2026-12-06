-- Additive-only sync of the database to prisma/schema.prisma (update branch).
-- Creates the tables, enum types, columns, indexes and foreign keys the app needs.
-- It never drops or renames anything, so data and columns from the old schema stay.
-- Safe to run more than once. Generated 2026-12-06 from `prisma migrate diff`.

BEGIN;

DO $$ BEGIN
  CREATE TYPE "RiderVerificationStatus" AS ENUM ('pending', 'needs_info', 'verified', 'rejected', 'expired');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "SmileIdJobStatus" AS ENUM ('initiated', 'clear', 'attention', 'block', 'error');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "BvnVerificationStatus" AS ENUM ('initiated', 'otp_sent', 'verified', 'review', 'failed', 'expired');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "LocationSource" AS ENUM ('loan_application', 'delivery', 'tracker', 'home_address');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "AddressVerificationStatus" AS ENUM ('requested', 'verified', 'not_verified', 'unable_to_verify', 'cancelled', 'error');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "DeletionRequestStatus" AS ENUM ('pending', 'completed', 'rejected', 'cancelled');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "BikeUnitStatus" AS ENUM ('in_stock', 'allocated', 'repossessed', 'retired');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ReceiptType" AS ENUM ('full_payment', 'bnpl_sale', 'ownership_transfer');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE "ReceiptStatus" AS ENUM ('issued', 'voided');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE "guarantors"
  ADD COLUMN IF NOT EXISTS "address" TEXT,
  ADD COLUMN IF NOT EXISTS "addressProofStatus" TEXT,
  ADD COLUMN IF NOT EXISTS "addressProofUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "consentText" TEXT,
  ADD COLUMN IF NOT EXISTS "inviteToken" TEXT,
  ADD COLUMN IF NOT EXISTS "invitedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "jobType" TEXT,
  ADD COLUMN IF NOT EXISTS "kind" TEXT,
  ADD COLUMN IF NOT EXISTS "ninCheckedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "ninEncrypted" TEXT,
  ADD COLUMN IF NOT EXISTS "ninLast4" TEXT,
  ADD COLUMN IF NOT EXISTS "ninNameOnRecord" TEXT,
  ADD COLUMN IF NOT EXISTS "ninVerified" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "photoUrl" TEXT,
  ADD COLUMN IF NOT EXISTS "respondedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "workplaceProofUrl" TEXT;

ALTER TABLE "kyc_documents"
  ADD COLUMN IF NOT EXISTS "providerId" TEXT,
  ADD COLUMN IF NOT EXISTS "rejectionReason" TEXT;

ALTER TABLE "loans"
  ADD COLUMN IF NOT EXISTS "affordability" TEXT,
  ADD COLUMN IF NOT EXISTS "affordabilityRequestedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "affordabilityRequestedBy" TEXT,
  ADD COLUMN IF NOT EXISTS "gracePeriodDays" INTEGER NOT NULL DEFAULT 3,
  ADD COLUMN IF NOT EXISTS "healthInsuranceFee" DECIMAL(15,2) NOT NULL DEFAULT 60000,
  ADD COLUMN IF NOT EXISTS "lateFeePercent" DECIMAL(5,2) NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS "numberOfInstallments" INTEGER,
  ADD COLUMN IF NOT EXISTS "planChangedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "planChanges" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS "planOffer" JSONB,
  ADD COLUMN IF NOT EXISTS "processingFee" DECIMAL(15,2) NOT NULL DEFAULT 20000,
  ADD COLUMN IF NOT EXISTS "repaymentDayOfWeek" INTEGER,
  ADD COLUMN IF NOT EXISTS "repaymentIntervalDays" INTEGER NOT NULL DEFAULT 2,
  ADD COLUMN IF NOT EXISTS "savingsPerDay" DECIMAL(15,2) NOT NULL DEFAULT 1000;

ALTER TABLE "users"
  ADD COLUMN IF NOT EXISTS "bvnVerified" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "bvnVerifiedAt" TIMESTAMP(3),
  ADD COLUMN IF NOT EXISTS "ninVerified" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "ninVerifiedAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "account_deletion_requests" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "DeletionRequestStatus" NOT NULL DEFAULT 'pending',
    "reason" TEXT,
    "rejectionReason" TEXT,
    "adminNotes" TEXT,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "account_deletion_requests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "rider_platforms" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "logoUrl" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "requiresRiderId" BOOLEAN NOT NULL DEFAULT false,
    "riderIdLabel" TEXT,
    "partnerCheckAvailable" BOOLEAN NOT NULL DEFAULT false,
    "instructions" TEXT,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rider_platforms_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "rider_verifications" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "platformId" TEXT NOT NULL,
    "status" "RiderVerificationStatus" NOT NULL DEFAULT 'pending',
    "riderIdOnPlatform" TEXT,
    "platformPhone" TEXT,
    "profileScreenshotPath" TEXT,
    "activityScreenshotPath" TEXT NOT NULL,
    "startedWorkingAt" TIMESTAMP(3),
    "recordingPath" TEXT,
    "flags" TEXT[],
    "rejectionReason" TEXT,
    "reviewerNotes" TEXT,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "verifiedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rider_verifications_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "smile_id_jobs" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "SmileIdJobStatus" NOT NULL DEFAULT 'initiated',
    "reason" TEXT,
    "idType" TEXT NOT NULL,
    "idNumberLast4" TEXT NOT NULL,
    "smileJobId" TEXT,
    "provider" TEXT NOT NULL DEFAULT 'smile_id',
    "idNumberEncrypted" TEXT,
    "faceConfidence" DOUBLE PRECISION,
    "faceThreshold" DOUBLE PRECISION,
    "idPhotoUrl" TEXT,
    "livenessSessionId" TEXT,
    "livenessPassed" BOOLEAN,
    "livenessScore" DOUBLE PRECISION,
    "submittedAt" TIMESTAMP(3),
    "nimcFullName" TEXT,
    "nimcDob" TEXT,
    "nameMatched" BOOLEAN,
    "bvnNameMatched" BOOLEAN,
    "dobMatched" BOOLEAN,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewOutcome" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "smile_id_jobs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "bike_units" (
    "id" TEXT NOT NULL,
    "bikeId" TEXT NOT NULL,
    "chassisNumber" TEXT NOT NULL,
    "motorNumber" TEXT,
    "batterySerial" TEXT,
    "color" TEXT,
    "status" "BikeUnitStatus" NOT NULL DEFAULT 'in_stock',
    "notes" TEXT,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bike_units_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "receipts" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "type" "ReceiptType" NOT NULL,
    "status" "ReceiptStatus" NOT NULL DEFAULT 'issued',
    "userId" TEXT NOT NULL,
    "bikeUnitId" TEXT NOT NULL,
    "orderId" TEXT,
    "loanId" TEXT,
    "amountPaid" DECIMAL(15,2) NOT NULL,
    "totalPrice" DECIMAL(15,2) NOT NULL,
    "balanceRemaining" DECIMAL(15,2) NOT NULL DEFAULT 0,
    "paymentReference" TEXT,
    "snapshot" JSONB NOT NULL,
    "issuedBy" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "emailedAt" TIMESTAMP(3),
    "emailError" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidedBy" TEXT,
    "voidReason" TEXT,

    CONSTRAINT "receipts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "address_verifications" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'bytid',
    "status" "AddressVerificationStatus" NOT NULL DEFAULT 'requested',
    "providerId" TEXT,
    "referenceId" TEXT,
    "verificationId" TEXT,
    "candidateId" TEXT,
    "taskStatus" TEXT,
    "linkUrl" TEXT,
    "linkExpiresAt" TIMESTAMP(3),
    "flatNumber" TEXT,
    "buildingNumber" TEXT NOT NULL,
    "street" TEXT NOT NULL,
    "landmark" TEXT,
    "city" TEXT NOT NULL,
    "lga" TEXT,
    "state" TEXT NOT NULL,
    "isFlagged" BOOLEAN NOT NULL DEFAULT false,
    "agentLatitude" DOUBLE PRECISION,
    "agentLongitude" DOUBLE PRECISION,
    "distanceMeters" DOUBLE PRECISION,
    "agentNotes" TEXT[],
    "reportUrl" TEXT,
    "failureReason" TEXT,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewOutcome" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "address_verifications_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "integration_settings" (
    "key" TEXT NOT NULL,
    "valueEncrypted" TEXT NOT NULL,
    "updatedBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "integration_settings_pkey" PRIMARY KEY ("key")
);

CREATE TABLE IF NOT EXISTS "bvn_verifications" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "BvnVerificationStatus" NOT NULL DEFAULT 'initiated',
    "bvnEncrypted" TEXT NOT NULL,
    "bvnLast4" TEXT NOT NULL,
    "monoSessionId" TEXT,
    "sessionExpiresAt" TIMESTAMP(3) NOT NULL,
    "otpMethod" TEXT,
    "otpAttempts" INTEGER NOT NULL DEFAULT 0,
    "bvnFullName" TEXT,
    "bvnDob" TEXT,
    "nameMatched" BOOLEAN,
    "dobMatched" BOOLEAN,
    "ninMatched" BOOLEAN,
    "watchListed" BOOLEAN,
    "failureReason" TEXT,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "bvn_verifications_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "location_checkpoints" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "loanId" TEXT,
    "orderId" TEXT,
    "source" "LocationSource" NOT NULL,
    "latitude" DOUBLE PRECISION NOT NULL,
    "longitude" DOUBLE PRECISION NOT NULL,
    "accuracyMeters" DOUBLE PRECISION,
    "recordedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "statedAddress" TEXT,
    "statedLatitude" DOUBLE PRECISION,
    "statedLongitude" DOUBLE PRECISION,
    "statedPrecision" TEXT,
    "distanceFromStatedKm" DOUBLE PRECISION,
    "addressCheck" TEXT,
    "addressCheckedAt" TIMESTAMP(3),

    CONSTRAINT "location_checkpoints_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "sign_in_events" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "city" TEXT,
    "region" TEXT,
    "country" TEXT,
    "flagged" BOOLEAN NOT NULL DEFAULT false,
    "flagReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sign_in_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "loan_settings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "repaymentIntervalDays" INTEGER NOT NULL DEFAULT 7,
    "repaymentDayOfWeek" INTEGER,
    "interestRatePercent" DECIMAL(5,2) NOT NULL DEFAULT 4,
    "processingFee" DECIMAL(15,2) NOT NULL DEFAULT 20000,
    "healthInsuranceFee" DECIMAL(15,2) NOT NULL DEFAULT 60000,
    "savingsPerDay" DECIMAL(15,2) NOT NULL DEFAULT 1000,
    "tenureOptions" INTEGER[] DEFAULT ARRAY[6, 12, 18]::INTEGER[],
    "defaultTenure" INTEGER NOT NULL DEFAULT 12,
    "lateFeePercent" DECIMAL(5,2) NOT NULL DEFAULT 2,
    "gracePeriodDays" INTEGER NOT NULL DEFAULT 3,
    "minLoanAmount" DECIMAL(15,2) NOT NULL DEFAULT 100000,
    "maxLoanAmount" DECIMAL(15,2) NOT NULL DEFAULT 5000000,
    "minMonthlyIncome" DECIMAL(15,2) NOT NULL DEFAULT 50000,
    "deliveryFeeLagos" DECIMAL(15,2) NOT NULL DEFAULT 10000,
    "deliveryFeeOtherStates" DECIMAL(15,2) NOT NULL DEFAULT 20000,
    "outrightDeliveryFeeLagos" DECIMAL(15,2) NOT NULL DEFAULT 30000,
    "outrightDeliveryFeeOtherStates" DECIMAL(15,2) NOT NULL DEFAULT 70000,
    "maxRepaymentToIncomePercent" DECIMAL(5,2) NOT NULL DEFAULT 30,
    "collectionRetries" INTEGER NOT NULL DEFAULT 3,
    "missedPaymentsBeforeDefault" INTEGER NOT NULL DEFAULT 3,
    "maxBankAccounts" INTEGER NOT NULL DEFAULT 3,
    "maxPlanChanges" INTEGER NOT NULL DEFAULT 3,
    "level1MaxLoan" DECIMAL(15,2) NOT NULL DEFAULT 1500000,
    "level1MaxBikes" INTEGER NOT NULL DEFAULT 1,
    "level2MaxLoan" DECIMAL(15,2) NOT NULL DEFAULT 3000000,
    "level2MaxBikes" INTEGER NOT NULL DEFAULT 2,
    "level3MaxLoan" DECIMAL(15,2) NOT NULL DEFAULT 5000000,
    "level3MaxBikes" INTEGER NOT NULL DEFAULT 5,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loan_settings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "debit_mandates" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "loanId" TEXT,
    "provider" TEXT NOT NULL DEFAULT 'mono',
    "reference" TEXT NOT NULL,
    "monoMandateId" TEXT,
    "monoUrl" TEXT,
    "status" TEXT NOT NULL DEFAULT 'initiated',
    "readyToDebit" BOOLEAN NOT NULL DEFAULT false,
    "amountLimit" DECIMAL(15,2) NOT NULL,
    "startDate" TIMESTAMP(3) NOT NULL,
    "endDate" TIMESTAMP(3) NOT NULL,
    "bankName" TEXT,
    "accountLast4" TEXT,
    "message" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "debit_mandates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "credit_checks" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "loanId" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'link_started',
    "monoAccountId" TEXT,
    "bankName" TEXT,
    "accountLast4" TEXT,
    "principalKobo" BIGINT,
    "interestRate" DECIMAL(5,2),
    "term" INTEGER,
    "bureauCheck" BOOLEAN NOT NULL DEFAULT true,
    "canAfford" BOOLEAN,
    "monthlyPaymentKobo" BIGINT,
    "monthlyInflowKobo" BIGINT,
    "totalDebtKobo" BIGINT,
    "debtByInstitution" JSONB,
    "assessedFrom" TIMESTAMP(3),
    "assessedTo" TIMESTAMP(3),
    "message" TEXT,
    "requestedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "credit_checks_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "account_deletion_requests_userId_idx" ON "account_deletion_requests"("userId");

CREATE INDEX IF NOT EXISTS "account_deletion_requests_status_idx" ON "account_deletion_requests"("status");

CREATE UNIQUE INDEX IF NOT EXISTS "rider_platforms_name_key" ON "rider_platforms"("name");

CREATE UNIQUE INDEX IF NOT EXISTS "rider_platforms_slug_key" ON "rider_platforms"("slug");

CREATE INDEX IF NOT EXISTS "rider_verifications_userId_idx" ON "rider_verifications"("userId");

CREATE INDEX IF NOT EXISTS "rider_verifications_status_idx" ON "rider_verifications"("status");

CREATE INDEX IF NOT EXISTS "rider_verifications_platformId_riderIdOnPlatform_idx" ON "rider_verifications"("platformId", "riderIdOnPlatform");

CREATE UNIQUE INDEX IF NOT EXISTS "smile_id_jobs_livenessSessionId_key" ON "smile_id_jobs"("livenessSessionId");

CREATE INDEX IF NOT EXISTS "smile_id_jobs_userId_idx" ON "smile_id_jobs"("userId");

CREATE INDEX IF NOT EXISTS "smile_id_jobs_status_idx" ON "smile_id_jobs"("status");

CREATE UNIQUE INDEX IF NOT EXISTS "bike_units_chassisNumber_key" ON "bike_units"("chassisNumber");

CREATE INDEX IF NOT EXISTS "bike_units_bikeId_status_idx" ON "bike_units"("bikeId", "status");

CREATE UNIQUE INDEX IF NOT EXISTS "receipts_number_key" ON "receipts"("number");

CREATE INDEX IF NOT EXISTS "receipts_userId_idx" ON "receipts"("userId");

CREATE INDEX IF NOT EXISTS "receipts_bikeUnitId_idx" ON "receipts"("bikeUnitId");

CREATE INDEX IF NOT EXISTS "receipts_loanId_idx" ON "receipts"("loanId");

CREATE INDEX IF NOT EXISTS "receipts_orderId_idx" ON "receipts"("orderId");

CREATE INDEX IF NOT EXISTS "address_verifications_userId_idx" ON "address_verifications"("userId");

CREATE INDEX IF NOT EXISTS "address_verifications_status_idx" ON "address_verifications"("status");

CREATE INDEX IF NOT EXISTS "address_verifications_providerId_idx" ON "address_verifications"("providerId");

CREATE INDEX IF NOT EXISTS "address_verifications_referenceId_idx" ON "address_verifications"("referenceId");

CREATE INDEX IF NOT EXISTS "bvn_verifications_userId_idx" ON "bvn_verifications"("userId");

CREATE INDEX IF NOT EXISTS "bvn_verifications_status_idx" ON "bvn_verifications"("status");

CREATE INDEX IF NOT EXISTS "location_checkpoints_userId_idx" ON "location_checkpoints"("userId");

CREATE INDEX IF NOT EXISTS "location_checkpoints_loanId_idx" ON "location_checkpoints"("loanId");

CREATE INDEX IF NOT EXISTS "location_checkpoints_orderId_idx" ON "location_checkpoints"("orderId");

CREATE INDEX IF NOT EXISTS "location_checkpoints_source_idx" ON "location_checkpoints"("source");

CREATE INDEX IF NOT EXISTS "sign_in_events_userId_idx" ON "sign_in_events"("userId");

CREATE INDEX IF NOT EXISTS "sign_in_events_flagged_idx" ON "sign_in_events"("flagged");

CREATE INDEX IF NOT EXISTS "sign_in_events_createdAt_idx" ON "sign_in_events"("createdAt");

CREATE UNIQUE INDEX IF NOT EXISTS "debit_mandates_reference_key" ON "debit_mandates"("reference");

CREATE UNIQUE INDEX IF NOT EXISTS "debit_mandates_monoMandateId_key" ON "debit_mandates"("monoMandateId");

CREATE INDEX IF NOT EXISTS "debit_mandates_userId_status_idx" ON "debit_mandates"("userId", "status");

CREATE UNIQUE INDEX IF NOT EXISTS "credit_checks_reference_key" ON "credit_checks"("reference");

CREATE INDEX IF NOT EXISTS "credit_checks_loanId_createdAt_idx" ON "credit_checks"("loanId", "createdAt");

CREATE INDEX IF NOT EXISTS "credit_checks_monoAccountId_idx" ON "credit_checks"("monoAccountId");

CREATE UNIQUE INDEX IF NOT EXISTS "guarantors_inviteToken_key" ON "guarantors"("inviteToken");

DO $$ BEGIN
  ALTER TABLE "orders" ADD CONSTRAINT "orders_bikeId_fkey" FOREIGN KEY ("bikeId") REFERENCES "bikes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "account_deletion_requests" ADD CONSTRAINT "account_deletion_requests_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "rider_verifications" ADD CONSTRAINT "rider_verifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "rider_verifications" ADD CONSTRAINT "rider_verifications_platformId_fkey" FOREIGN KEY ("platformId") REFERENCES "rider_platforms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "smile_id_jobs" ADD CONSTRAINT "smile_id_jobs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "bike_units" ADD CONSTRAINT "bike_units_bikeId_fkey" FOREIGN KEY ("bikeId") REFERENCES "bikes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "receipts" ADD CONSTRAINT "receipts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "receipts" ADD CONSTRAINT "receipts_bikeUnitId_fkey" FOREIGN KEY ("bikeUnitId") REFERENCES "bike_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "receipts" ADD CONSTRAINT "receipts_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "receipts" ADD CONSTRAINT "receipts_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "loans"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "address_verifications" ADD CONSTRAINT "address_verifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "bvn_verifications" ADD CONSTRAINT "bvn_verifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "location_checkpoints" ADD CONSTRAINT "location_checkpoints_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "location_checkpoints" ADD CONSTRAINT "location_checkpoints_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "loans"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "location_checkpoints" ADD CONSTRAINT "location_checkpoints_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "sign_in_events" ADD CONSTRAINT "sign_in_events_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "debit_mandates" ADD CONSTRAINT "debit_mandates_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "debit_mandates" ADD CONSTRAINT "debit_mandates_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "loans"("id") ON DELETE SET NULL ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "credit_checks" ADD CONSTRAINT "credit_checks_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "credit_checks" ADD CONSTRAINT "credit_checks_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "loans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

COMMIT;
