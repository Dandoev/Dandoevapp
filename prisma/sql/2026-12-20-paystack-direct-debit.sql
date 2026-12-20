-- Paystack direct debit: each mandate (one per bank account) keeps the authorization code we
-- charge. Additive and safe to run more than once; nothing is dropped.
BEGIN;
ALTER TABLE "debit_mandates" ADD COLUMN IF NOT EXISTS "authorizationCode" TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS "debit_mandates_authorizationCode_key" ON "debit_mandates"("authorizationCode");
COMMIT;
