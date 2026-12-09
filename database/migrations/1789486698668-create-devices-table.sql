CREATE TABLE IF NOT EXISTS "devices" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "user_id" INTEGER not null,
  "team_id" INTEGER not null,
  "platform" TEXT CHECK ("platform" IN ('ios', 'android')) not null,
  "token" TEXT not null,
  "app_version" TEXT,
  "alerts_quota" INTEGER not null default 1,
  "alerts_incidents" INTEGER not null default 1,
  "last_seen_at" TEXT,
  "created_at" TEXT not null default CURRENT_TIMESTAMP,
  "updated_at" TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS "devices_platform_token_unique" ON "devices" ("platform", "token");
CREATE INDEX IF NOT EXISTS "devices_user_team_index" ON "devices" ("user_id", "team_id");
