CREATE TABLE IF NOT EXISTS "map_themes" (
  "id" BIGSERIAL PRIMARY KEY,
  "uuid" TEXT,
  "user_id" BIGINT NOT NULL,
  "slug" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "author_name" TEXT NOT NULL,
  "mode" TEXT NOT NULL DEFAULT 'light' CHECK ("mode" IN ('light', 'dark')),
  "category" TEXT NOT NULL DEFAULT 'community' CHECK ("category" IN ('default', 'minimal', 'dark', 'vibrant', 'retro', 'nature', 'snazzy', 'community')),
  "base_theme" TEXT NOT NULL DEFAULT 'light',
  "palette" TEXT NOT NULL,
  "tags" TEXT NOT NULL DEFAULT '[]',
  "source_url" TEXT,
  "votes_count" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'published' CHECK ("status" IN ('published', 'pending', 'archived')),
  "featured" BOOLEAN NOT NULL DEFAULT FALSE,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS "map_themes_slug_unique" ON "map_themes" ("slug");
CREATE INDEX IF NOT EXISTS "map_themes_status_votes" ON "map_themes" ("status", "votes_count");
CREATE INDEX IF NOT EXISTS "map_themes_user_id" ON "map_themes" ("user_id");

CREATE TABLE IF NOT EXISTS "map_theme_votes" (
  "id" BIGSERIAL PRIMARY KEY,
  "theme_slug" TEXT NOT NULL,
  "map_theme_id" BIGINT,
  "user_id" BIGINT NOT NULL,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS "map_theme_votes_slug_user_unique" ON "map_theme_votes" ("theme_slug", "user_id");
CREATE INDEX IF NOT EXISTS "map_theme_votes_slug_index" ON "map_theme_votes" ("theme_slug");
CREATE INDEX IF NOT EXISTS "map_theme_votes_user_index" ON "map_theme_votes" ("user_id");
