import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import type { PublicTheme } from '@/lib/publication-policy';

export const publicationIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const publicationExpiryReason = 'Истёк срок рубрики';

export async function countVisibleSavedPublications(userId: string, theme: PublicTheme, leadId?: string): Promise<number> {
  const [result] = await prisma.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count
    FROM "SavedNews" AS saved
    WHERE saved."userId" = ${userId}
      AND saved."publicationTheme" = ${theme}
      ${leadId ? Prisma.sql`AND saved."leadId" = ${leadId}` : Prisma.empty}
      AND NOT EXISTS (
        SELECT 1 FROM "LeadDeletion" AS removal
        WHERE removal."id" = saved."leadId" AND removal."reason" <> ${publicationExpiryReason}
      )
      AND NOT EXISTS (
        SELECT 1 FROM "Lead" AS original
        WHERE original."id" = saved."leadId"
          AND (original."deletedAt" IS NOT NULL
            OR original."accessMode" <> 'PUBLIC'
            OR original."publicationTheme" IS DISTINCT FROM saved."publicationTheme")
      )
  `;
  return result.count;
}
