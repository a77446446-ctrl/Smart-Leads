BEGIN;

CREATE TABLE "DailyPublicationHistory" (
  "day" DATE NOT NULL,
  "theme" TEXT NOT NULL,
  "accessMode" TEXT NOT NULL,
  "count" INTEGER NOT NULL,
  PRIMARY KEY ("day", "theme", "accessMode")
);

-- Оставшиеся лиды учитываются при чтении. В историю попадают только окончательно удалённые записи.
CREATE FUNCTION record_daily_publication_history() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "DailyPublicationHistory" ("day", "theme", "accessMode", "count")
  SELECT (lead."createdAt" + INTERVAL '3 hours')::date AS "day",
    COALESCE(lead."publicationTheme", CASE WHEN lead."accessMode" = 'CONTACT' THEN category.theme END, '') AS "theme",
    lead."accessMode", COUNT(*)::int
  FROM removed_publications AS lead
  LEFT JOIN "Category" AS category ON category.id = lead."categoryId"
  WHERE lead."duplicateOfId" IS NULL AND lead.status <> 'SPAM' AND lead."moderationReason" IS NULL
  GROUP BY 1, 2, 3
  ORDER BY 1, 2, 3
  ON CONFLICT ("day", "theme", "accessMode") DO UPDATE
    SET "count" = "DailyPublicationHistory"."count" + EXCLUDED."count";
  RETURN NULL;
END $$;

CREATE TRIGGER daily_publication_history
AFTER DELETE ON "Lead" REFERENCING OLD TABLE AS removed_publications
FOR EACH STATEMENT EXECUTE FUNCTION record_daily_publication_history();

COMMIT;
