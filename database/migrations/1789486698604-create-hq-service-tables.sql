-- WRITTEN BY HAND, from `connectCodesMigrationSql()` in `@stacksjs/hq/service` (#110).
--
-- One pending or approved `buddy hq:connect mapshq` attempt. Rows are written
-- only by `sqlConnectCodeStore` (app/Hq/service.ts). The code itself is never
-- stored: `code_hash` is its SHA-256, and `sealed_grant` is the project's keys
-- encrypted under a key derived from the code, readable once by the CLI that
-- holds it. Expired rows are pruned by the store.
--
-- The name ends in `-create-hq-service-tables.sql`, the suffix `buddy
-- make:hq-service` looks for, so the scaffold never adds a second one. The
-- scaffold's other tables are not needed here: projects are `projects` (#69),
-- keys are `api_keys` (#70) and usage is `usage_counters` (#75).
--
-- Not backed by an app/Models/*.ts: the key is the hash, with no surrogate id
-- the store's INSERT could fill. Valid on SQLite and PostgreSQL as written.
CREATE TABLE IF NOT EXISTS hq_connect_codes (code_hash CHAR(64) NOT NULL,app VARCHAR(64) NOT NULL,status VARCHAR(16) NOT NULL,sealed_grant TEXT,claim CHAR(36),expires_at BIGINT NOT NULL,PRIMARY KEY (code_hash));
CREATE INDEX IF NOT EXISTS hq_connect_codes_expires_at ON hq_connect_codes (expires_at);
