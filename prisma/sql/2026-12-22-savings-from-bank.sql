-- Savings plans can be paid by direct debit from the customer's bank ("bank") or from the
-- wallet ("wallet", as before). A bank debit still on its way leaves its contribution "pending".
-- Additive and safe to run more than once; nothing is dropped.
BEGIN;
ALTER TABLE "savings_goals" ADD COLUMN IF NOT EXISTS "source" TEXT NOT NULL DEFAULT 'wallet';

-- Existing customers: plans already running move to direct debit when the customer has a bank
-- account linked for it (the wallet still stands in if the bank can't pay). Customers without
-- one stay on the wallet; the app offers them "Pay from my bank instead".
CREATE TEMP TABLE "_savings_to_bank" ON COMMIT DROP AS
  SELECT g."id", g."userId"
    FROM "savings_goals" g
   WHERE g."status" = 'active'
     AND g."source" = 'wallet'
     AND EXISTS (
       SELECT 1 FROM "debit_mandates" m
        WHERE m."userId" = g."userId"
          AND m."status" IN ('approved', 'ready')
          AND m."endDate" >= CURRENT_TIMESTAMP
     );

UPDATE "savings_goals" SET "source" = 'bank', "updatedAt" = CURRENT_TIMESTAMP
 WHERE "id" IN (SELECT "id" FROM "_savings_to_bank");

-- Tell them, in the app's notifications (once per customer).
INSERT INTO "notifications" ("id", "userId", "type", "title", "message", "isRead", "createdAt")
SELECT gen_random_uuid()::text, u."userId", 'savings_source_changed', 'Savings now from your bank',
       'Your savings plan is now paid by direct debit from your linked bank account. Your wallet only stands in if the bank can''t pay. The amount, how often and the release date stay the same.',
       false, CURRENT_TIMESTAMP
  FROM (SELECT DISTINCT "userId" FROM "_savings_to_bank") u;
COMMIT;
