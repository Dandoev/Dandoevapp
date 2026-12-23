-- DandoEv Rider app push notifications: each signed-in phone's push token.
-- Idempotent: safe to run more than once.
ALTER TABLE "ops_rider_sessions" ADD COLUMN IF NOT EXISTS "pushToken" TEXT;
ALTER TABLE "ops_rider_sessions" ADD COLUMN IF NOT EXISTS "pushPlatform" TEXT;
