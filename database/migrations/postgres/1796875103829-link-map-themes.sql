-- Databases whose theme tables were made before 20 December 2026 have neither
-- their foreign keys nor the time type the models declare (#492). Newer ones
-- have both, and nothing here changes them.
DO $stacks$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'map_themes' AND column_name = 'created_at' AND data_type = 'timestamp with time zone') THEN
    ALTER TABLE "map_themes"
      ALTER COLUMN "created_at" DROP DEFAULT,
      ALTER COLUMN "created_at" TYPE timestamp USING "created_at" AT TIME ZONE 'utc',
      ALTER COLUMN "created_at" SET DEFAULT (now() AT TIME ZONE 'utc'),
      ALTER COLUMN "updated_at" TYPE timestamp USING "updated_at" AT TIME ZONE 'utc';
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'map_theme_votes' AND column_name = 'created_at' AND data_type = 'timestamp with time zone') THEN
    ALTER TABLE "map_theme_votes"
      ALTER COLUMN "created_at" DROP DEFAULT,
      ALTER COLUMN "created_at" TYPE timestamp USING "created_at" AT TIME ZONE 'utc',
      ALTER COLUMN "created_at" SET DEFAULT (now() AT TIME ZONE 'utc'),
      ALTER COLUMN "updated_at" TYPE timestamp USING "updated_at" AT TIME ZONE 'utc';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'map_themes_user_id_fkey') THEN
    ALTER TABLE "map_themes" ADD CONSTRAINT "map_themes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id");
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'map_theme_votes_map_theme_id_fkey') THEN
    ALTER TABLE "map_theme_votes" ADD CONSTRAINT "map_theme_votes_map_theme_id_fkey" FOREIGN KEY ("map_theme_id") REFERENCES "map_themes"("id");
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'map_theme_votes_user_id_fkey') THEN
    ALTER TABLE "map_theme_votes" ADD CONSTRAINT "map_theme_votes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id");
  END IF;
END $stacks$;
