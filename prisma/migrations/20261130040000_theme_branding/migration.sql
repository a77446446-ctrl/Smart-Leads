-- Сохраняем историческое оформление под его прежней темой.
-- Если название бренда произвольное, используем тему на момент обновления.
DO $$
DECLARE
  legacy text;
  brand_name text;
  owner_theme text;
BEGIN
  SELECT value INTO legacy FROM "Setting" WHERE key = 'smart_leads_branding';
  IF legacy IS NULL THEN RETURN; END IF;
  BEGIN
    brand_name := lower(trim(legacy::jsonb ->> 'name'));
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN;
  END;
  SELECT id INTO owner_theme FROM (VALUES
    ('news', 'новости'), ('jobs', 'работа'), ('orders', 'заказы'),
    ('property', 'аренда и недвижимость'), ('goods', 'товары'), ('commerce', 'коммерция'),
    ('services', 'услуги'), ('events', 'события и отдых'), ('free', 'отдам даром')
  ) AS themes(id, name) WHERE name = brand_name;
  IF owner_theme IS NULL THEN
    SELECT value INTO owner_theme FROM "Setting" WHERE key = 'application_theme';
  END IF;
  IF owner_theme IS NOT NULL THEN
    INSERT INTO "Setting" (id, key, value)
    VALUES (gen_random_uuid()::text, 'smart_leads_branding_' || owner_theme, legacy)
    ON CONFLICT (key) DO NOTHING;
  END IF;
END $$;
