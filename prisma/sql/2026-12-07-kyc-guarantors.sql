-- Guarantors become KYC step 6: added once per customer (no loan yet) and copied onto
-- each application. Additive and safe to run more than once; nothing is dropped.
BEGIN;

-- A KYC guarantor has no loan.
ALTER TABLE "guarantors" ALTER COLUMN "loanId" DROP NOT NULL;

-- On a loan's copy: the guarantor row it was copied from (their answers sync to the copy).
ALTER TABLE "guarantors" ADD COLUMN IF NOT EXISTS "sourceGuarantorId" TEXT;
CREATE INDEX IF NOT EXISTS "guarantors_sourceGuarantorId_idx" ON "guarantors" ("sourceGuarantorId");
CREATE INDEX IF NOT EXISTS "guarantors_applicantUserId_loanId_idx" ON "guarantors" ("applicantUserId", "loanId");

COMMIT;
