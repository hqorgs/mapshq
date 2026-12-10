CREATE TABLE IF NOT EXISTS "map_themes" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "uuid" TEXT,
  "user_id" INTEGER not null,
  "slug" TEXT not null,
  "name" TEXT not null,
  "description" TEXT not null default '',
  "author_name" TEXT not null,
  "mode" TEXT CHECK ("mode" IN ('light', 'dark')) not null default 'light',
  "category" TEXT CHECK ("category" IN ('default', 'minimal', 'dark', 'vibrant', 'retro', 'nature', 'snazzy', 'community')) not null default 'community',
  "base_theme" TEXT not null default 'light',
  "palette" TEXT not null,
  "tags" TEXT not null default '[]',
  "source_url" TEXT,
  "votes_count" INTEGER not null default 0,
  "status" TEXT CHECK ("status" IN ('published', 'pending', 'archived')) not null default 'published',
  "featured" INTEGER not null default 0,
  "created_at" TEXT not null default CURRENT_TIMESTAMP,
  "updated_at" TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS "map_themes_slug_unique" ON "map_themes" ("slug");
CREATE INDEX IF NOT EXISTS "map_themes_status_votes" ON "map_themes" ("status", "votes_count");
CREATE INDEX IF NOT EXISTS "map_themes_user_id" ON "map_themes" ("user_id");

CREATE TABLE IF NOT EXISTS "map_theme_votes" (
  "id" INTEGER PRIMARY KEY AUTOINCREMENT,
  "theme_slug" TEXT not null,
  "map_theme_id" INTEGER,
  "user_id" INTEGER not null,
  "created_at" TEXT not null default CURRENT_TIMESTAMP,
  "updated_at" TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS "map_theme_votes_slug_user_unique" ON "map_theme_votes" ("theme_slug", "user_id");
CREATE INDEX IF NOT EXISTS "map_theme_votes_slug_index" ON "map_theme_votes" ("theme_slug");
CREATE INDEX IF NOT EXISTS "map_theme_votes_user_index" ON "map_theme_votes" ("user_id");
