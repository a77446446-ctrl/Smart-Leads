-- Меняем только стандартное имя системной рубрики. Связи используют прежний ID.
WITH labels(theme, name) AS (VALUES
  ('news', 'Разное'),
  ('jobs', 'Другие вакансии'),
  ('orders', 'Другие заказы'),
  ('property', 'Другие объявления'),
  ('goods', 'Другие товары'),
  ('commerce', 'Другие предложения'),
  ('services', 'Другие услуги'),
  ('events', 'Другие события'),
  ('free', 'Разное')
)
UPDATE "Category" AS c
SET "name" = labels.name
FROM labels
WHERE c."theme" = labels.theme
  AND c."slug" IN ('other', 'other-' || labels.theme)
  AND c."name" IN ('Другое', 'Прочее', 'Other');
