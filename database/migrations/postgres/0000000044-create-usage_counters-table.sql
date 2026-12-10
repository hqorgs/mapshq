-- WRITTEN BY HAND, from `usageCountersMigrationSql()` in `@stacksjs/hq/meter` (#75).
--
-- One row per (owner, meter, period): a team's billable units in a UTC month,
-- under the billing meters `sessions` and `requests` (ADR 0005). Written only
-- by `sqlCounterStore` (app/Billing/meter.ts), whose upsert adds on the
-- database's side, so any number of API processes converge on one total.
--
-- Not backed by an app/Models/*.ts: the table's key is the composite one
-- below, which a model cannot declare, and a generated surrogate id would have
-- no default the store could rely on. Valid on SQLite and PostgreSQL as written.
--
-- The PostgreSQL corpus's copy of database/migrations/1789486698598-create-usage_counters-table.sql.
-- Each dialect reads only its own directory, so without this copy a fresh
-- PostgreSQL database (CI, a new environment) never got the table.
CREATE TABLE IF NOT EXISTS "usage_counters" (
  "owner" varchar(191) NOT NULL,
  "meter" varchar(64) NOT NULL,
  "period" varchar(16) NOT NULL,
  "used" bigint NOT NULL DEFAULT 0,
  "updated_at" timestamp DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("owner", "meter", "period")
);
