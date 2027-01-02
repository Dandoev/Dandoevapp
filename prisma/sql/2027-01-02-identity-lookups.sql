-- Lookups staff run in Admin → Lookup (src/lib/mono-lookups.ts).
-- Only adds one table. Safe to run more than once. Run before deploying the code.
BEGIN;

CREATE TABLE IF NOT EXISTS "identity_lookups" (
  "id" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "name" TEXT,
  "numberLast4" TEXT,
  "numberHash" TEXT,
  "summary" TEXT,
  "inputEncrypted" TEXT NOT NULL,
  "resultEncrypted" TEXT,
  "message" TEXT,
  "providerRef" TEXT,
  "reason" TEXT,
  "createdBy" TEXT NOT NULL,
  "createdByName" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "completedAt" TIMESTAMP(3),
  CONSTRAINT "identity_lookups_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "identity_lookups_createdAt_idx" ON "identity_lookups"("createdAt");
CREATE INDEX IF NOT EXISTS "identity_lookups_type_createdAt_idx" ON "identity_lookups"("type", "createdAt");
CREATE INDEX IF NOT EXISTS "identity_lookups_numberHash_idx" ON "identity_lookups"("numberHash");

-- Only our server reads this: its role isn't held back by this, Supabase's public key is.
ALTER TABLE "identity_lookups" ENABLE ROW LEVEL SECURITY;

COMMIT;
