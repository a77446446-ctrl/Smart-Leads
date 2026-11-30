-- Изоляция категорий по темам приложения с сохранением текущих категорий за выбранной темой.
ALTER TABLE "Category" ADD COLUMN IF NOT EXISTS "theme" TEXT;

CREATE INDEX IF NOT EXISTS "Category_theme_active_idx" ON "Category"("theme", "active");

UPDATE "Category"
SET "theme" = (
  SELECT "value" FROM "Setting"
  WHERE "key" = 'application_theme'
  LIMIT 1
)
WHERE "id" <> 'GLOBAL_PRO' AND "slug" <> 'global_pro' AND "theme" IS NULL;
