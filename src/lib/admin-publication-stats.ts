import type { PrismaClient } from '@prisma/client';
import type { ApplicationThemeId } from '@/lib/application-theme';
import { themeHasPublications } from '@/lib/publication-policy';

export function readDailyPublicationCounts(
  db: Pick<PrismaClient, '$queryRaw'>,
  firstDay: string,
  lastDay: string,
  theme: ApplicationThemeId | null,
) {
  const accessMode = theme ? (themeHasPublications(theme) ? 'PUBLIC' : 'CONTACT') : null;

  // Одним запросом читаем оставшиеся записи и историю в одном снимке базы.
  return db.$queryRaw<{ day: string; count: number }[]>`
    WITH live AS (
      SELECT (lead."createdAt" + INTERVAL '3 hours')::date AS "day", COUNT(*)::int AS "count"
      FROM "Lead" AS lead
      LEFT JOIN "Category" AS category ON category.id = lead."categoryId"
      WHERE lead."createdAt" >= ${firstDay}::date::timestamp - INTERVAL '3 hours'
        AND lead."createdAt" < (${lastDay}::date + 1)::timestamp - INTERVAL '3 hours'
        AND lead."duplicateOfId" IS NULL AND lead.status <> 'SPAM' AND lead."moderationReason" IS NULL
        AND (${theme}::text IS NULL OR (
          lead."accessMode" = ${accessMode}
          AND COALESCE(lead."publicationTheme", CASE WHEN lead."accessMode" = 'CONTACT' THEN category.theme END) = ${theme}
        ))
      GROUP BY 1
    ), totals AS (
      SELECT "day", "count" FROM live
      UNION ALL
      SELECT "day", "count" FROM "DailyPublicationHistory"
      WHERE "day" BETWEEN ${firstDay}::date AND ${lastDay}::date
        AND (${theme}::text IS NULL OR ("theme" = ${theme} AND "accessMode" = ${accessMode}))
    )
    SELECT to_char("day", 'YYYY-MM-DD') AS "day", SUM("count")::int AS "count"
    FROM totals GROUP BY "day" ORDER BY "day"
  `;
}
