-- Savings plans customers choose themselves (with or without a bike plan), and each
-- contribution. Additive and safe to run more than once; nothing is dropped.
BEGIN;
CREATE TABLE IF NOT EXISTS "savings_goals" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "users"("id") ON UPDATE CASCADE ON DELETE RESTRICT,
  "frequency" TEXT NOT NULL,
  "intervalDays" INTEGER NOT NULL,
  "amount" DECIMAL(15,2) NOT NULL,
  "interestRatePercent" DECIMAL(5,2) NOT NULL,
  "savedAmount" DECIMAL(15,2) NOT NULL DEFAULT 0,
  "interestPaid" DECIMAL(15,2) NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'active',
  "startDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "releaseDate" TIMESTAMP(3) NOT NULL,
  "nextDueAt" TIMESTAMP(3) NOT NULL,
  "missedCount" INTEGER NOT NULL DEFAULT 0,
  "releasedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX IF NOT EXISTS "savings_goals_userId_idx" ON "savings_goals"("userId");
CREATE INDEX IF NOT EXISTS "savings_goals_status_nextDueAt_idx" ON "savings_goals"("status", "nextDueAt");
CREATE TABLE IF NOT EXISTS "savings_contributions" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "goalId" TEXT NOT NULL REFERENCES "savings_goals"("id") ON UPDATE CASCADE ON DELETE RESTRICT,
  "userId" TEXT NOT NULL,
  "amount" DECIMAL(15,2) NOT NULL,
  "status" TEXT NOT NULL,
  "reference" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "savings_contributions_reference_key" ON "savings_contributions"("reference");
CREATE INDEX IF NOT EXISTS "savings_contributions_goalId_idx" ON "savings_contributions"("goalId");
COMMIT;
