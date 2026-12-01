CREATE TABLE "TelegramDelivery" (
    "chatId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "availableAt" TIMESTAMP(3) NOT NULL,
    "lastError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TelegramDelivery_pkey" PRIMARY KEY ("chatId", "leadId"),
    CONSTRAINT "TelegramDelivery_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "TelegramDelivery_chatId_status_availableAt_idx" ON "TelegramDelivery"("chatId", "status", "availableAt");
CREATE INDEX "TelegramDelivery_chatId_updatedAt_idx" ON "TelegramDelivery"("chatId", "updatedAt");
CREATE INDEX "TelegramDelivery_leadId_idx" ON "TelegramDelivery"("leadId");
