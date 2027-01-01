-- Databases whose `hq_connect_codes` and `usage_counters` were made by the HQ
-- package before their models existed lack the columns the models added (#492).
-- Newer ones have them, and nothing here changes them.
ALTER TABLE "hq_connect_codes" ADD COLUMN IF NOT EXISTS "id" BIGSERIAL;
ALTER TABLE "hq_connect_codes" ADD COLUMN IF NOT EXISTS "failed_attempts" integer not null default 0;
CREATE INDEX IF NOT EXISTS "hq_connect_codes_expires_at" ON "hq_connect_codes" ("expires_at");
ALTER TABLE "usage_counters" ADD COLUMN IF NOT EXISTS "id" BIGSERIAL;
ALTER TABLE "usage_counters" ADD COLUMN IF NOT EXISTS "created_at" timestamp not null default (now() AT TIME ZONE 'utc');
