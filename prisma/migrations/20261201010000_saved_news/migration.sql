-- Снимок новости остаётся доступен после автоматической очистки ленты.
CREATE TABLE "SavedNews" (
    "userId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "rawText" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "categoryName" TEXT NOT NULL,
    "publishedAt" TIMESTAMP(3) NOT NULL,
    "savedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SavedNews_pkey" PRIMARY KEY ("userId", "leadId"),
    CONSTRAINT "SavedNews_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "SavedNews_userId_savedAt_leadId_idx" ON "SavedNews"("userId", "savedAt", "leadId");
