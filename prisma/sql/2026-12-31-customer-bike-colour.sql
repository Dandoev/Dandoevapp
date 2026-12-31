-- The colour the customer chose, on outright orders and payment-plan applications.
-- Only adds two empty columns. Safe to run more than once. Run before deploying the code.
BEGIN;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "bikeColor" TEXT;
ALTER TABLE "loans" ADD COLUMN IF NOT EXISTS "bikeColor" TEXT;
COMMIT;
