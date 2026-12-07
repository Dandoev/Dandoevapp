-- BNPL invoices (DEV-INV-000001), issued when an application is approved.
-- Additive and safe to run more than once; nothing is dropped.
BEGIN;

CREATE TABLE IF NOT EXISTS "invoices" (
    "id" TEXT NOT NULL,
    "number" SERIAL NOT NULL,
    "loanId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "snapshot" JSONB NOT NULL,
    "issuedBy" TEXT NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "emailedAt" TIMESTAMP(3),
    "voidedAt" TIMESTAMP(3),
    "voidReason" TEXT,
    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "invoices_number_key" ON "invoices"("number");
CREATE UNIQUE INDEX IF NOT EXISTS "invoices_loanId_key" ON "invoices"("loanId");
CREATE INDEX IF NOT EXISTS "invoices_userId_idx" ON "invoices"("userId");

DO $$ BEGIN
  ALTER TABLE "invoices" ADD CONSTRAINT "invoices_loanId_fkey" FOREIGN KEY ("loanId") REFERENCES "loans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  ALTER TABLE "invoices" ADD CONSTRAINT "invoices_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

COMMIT;
