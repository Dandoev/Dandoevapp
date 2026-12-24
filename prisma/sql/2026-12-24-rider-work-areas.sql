-- The areas a rider works in ("Ikeja", "Lekki", ...). Additive and safe to run more than once; nothing is dropped.
-- Run this BEFORE deploying the code that uses it. (The kind of work uses the existing "employmentStatus" column.)
BEGIN;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "workAreas" TEXT[] DEFAULT ARRAY[]::TEXT[];
COMMIT;
