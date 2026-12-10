-- Outright orders pay insurance and the processing fee with the bike (one payment).
ALTER TABLE orders ADD COLUMN IF NOT EXISTS "insuranceFee" DECIMAL(15,2) NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN IF NOT EXISTS "processingFee" DECIMAL(15,2) NOT NULL DEFAULT 0;
