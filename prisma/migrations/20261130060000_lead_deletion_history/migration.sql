CREATE TABLE "LeadDeletion" (
  "id" TEXT PRIMARY KEY,
  "title" TEXT NOT NULL,
  "categoryName" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "hiddenAt" TIMESTAMP(3) NOT NULL,
  "removedAt" TIMESTAMP(3)
);
CREATE INDEX "LeadDeletion_hiddenAt_id_idx" ON "LeadDeletion" ("hiddenAt", "id");

-- Запись о событии откатывается вместе с удалением при ошибке транзакции.
CREATE FUNCTION record_lead_deletion() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  event_time timestamp := clock_timestamp() AT TIME ZONE 'UTC';
  hidden_time timestamp;
  cause text;
  short_title text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD."deletedAt" IS NOT NULL OR NEW."deletedAt" IS NULL THEN RETURN NULL; END IF;
    hidden_time := LEAST(NEW."deletedAt", COALESCE(OLD."expiresAt", NEW."deletedAt"));
    cause := CASE WHEN current_setting('smart_leads.manual_delete', true) = 'yes'
      THEN 'Удалён администратором' ELSE 'Истёк срок рубрики' END;
  ELSE
    hidden_time := LEAST(event_time, COALESCE(OLD."deletedAt", event_time), COALESCE(OLD."expiresAt", event_time));
    cause := CASE WHEN OLD."deletedAt" IS NULL AND OLD."expiresAt" <= event_time
      THEN 'Истёк срок рубрики' ELSE 'Запись удалена' END;
  END IF;
  -- При признаках телефона, ссылки или имени пользователя оставляем идентификатор.
  short_title := CASE WHEN OLD.title ~* '[@:/+]|[[:digit:]]([ ()-]*[[:digit:]]){5}|[[:alnum:]-]+\.[[:alpha:]]{2,}'
    THEN 'Лид ' || left(OLD.id, 8) ELSE left(OLD.title, 160) END;
  INSERT INTO "LeadDeletion" ("id", "title", "categoryName", "reason", "hiddenAt", "removedAt")
  VALUES (OLD.id, short_title, COALESCE((SELECT name FROM "Category" WHERE id = OLD."categoryId"), 'Без рубрики'),
    cause, hidden_time, CASE WHEN TG_OP = 'DELETE' THEN event_time END)
  ON CONFLICT ("id") DO UPDATE SET "removedAt" = COALESCE("LeadDeletion"."removedAt", EXCLUDED."removedAt");
  RETURN NULL;
END $$;
CREATE TRIGGER lead_deletion_history AFTER UPDATE OF "deletedAt" OR DELETE ON "Lead"
FOR EACH ROW EXECUTE FUNCTION record_lead_deletion();
