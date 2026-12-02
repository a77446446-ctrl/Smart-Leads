BEGIN;

ALTER TABLE "SavedNews" ADD COLUMN "publicationTheme" TEXT NOT NULL DEFAULT 'news';
ALTER TABLE "SavedNews" DROP CONSTRAINT "SavedNews_pkey",
    ADD CONSTRAINT "SavedNews_pkey" PRIMARY KEY ("userId", "leadId", "publicationTheme");
DROP INDEX "SavedNews_userId_savedAt_leadId_idx";
CREATE INDEX "SavedNews_userId_publicationTheme_savedAt_leadId_idx"
    ON "SavedNews"("userId", "publicationTheme", "savedAt", "leadId");

CREATE TABLE "PublicationOpen" (
    "userId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "publicationTheme" TEXT NOT NULL,
    "lastOpenedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PublicationOpen_pkey" PRIMARY KEY ("userId", "leadId", "publicationTheme"),
    CONSTRAINT "PublicationOpen_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "PublicationOpen_userId_publicationTheme_lastOpenedAt_idx"
    ON "PublicationOpen"("userId", "publicationTheme", "lastOpenedAt");

COMMIT;
