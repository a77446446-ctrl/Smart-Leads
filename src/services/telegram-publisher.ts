import 'server-only';

import type { Prisma } from '@prisma/client';
import { getAppOrigin } from '@/lib/app-origin';
import { readTelegramPublishingConfig } from '@/lib/instance-config';
import { prisma } from '@/lib/prisma';
import { sendTelegramPublication, telegramPublicationMessage, TelegramPublishError } from '@/lib/telegram-bot-publishing';
import { isTelegramBotToken, isTelegramGroupId } from '@/lib/telegram-publishing-settings';

const INTERVAL_MS = 4_000;
const CLAIM_MS = 30_000;

async function claimPublication(chatId: string, themes: string[]) {
  return prisma.$transaction(async tx => {
    const [lease] = await tx.$queryRaw<{ acquired: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(hashtext('smart-leads:telegram-publication'), hashtext(${chatId})) AS acquired
    `;
    if (!lease?.acquired) return null;
    const now = new Date();
    const where: Prisma.LeadWhereInput = {
      status: 'NEW', deletedAt: null, duplicateOfId: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      ...(themes.length ? { AND: [{ OR: [
        { publicationTheme: { in: themes } }, { publicationTheme: null, category: { is: { theme: { in: themes } } } },
      ] }] } : {}),
    };

    await tx.telegramDelivery.updateMany({
      where: { chatId, status: 'SENDING', availableAt: { lte: now } },
      data: { status: 'UNCERTAIN', availableAt: new Date(now.getTime() + 60_000), lastError: 'Не удалось подтвердить предыдущую отправку.' },
    });
    const blocked = await tx.telegramDelivery.findFirst({
      where: { chatId, OR: [
        { status: 'SENDING' },
        { status: 'UNCERTAIN', availableAt: { gt: now } },
        { status: 'RETRY', availableAt: { gt: now }, lead: { is: where } },
        { updatedAt: { gt: new Date(now.getTime() - INTERVAL_MS) } },
      ] }, select: { leadId: true },
    });
    if (blocked) return null;

    const lead = await tx.lead.findFirst({
      where: { ...where, telegramDeliveries: { none: { chatId, status: { not: 'RETRY' } } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: {
        id: true, title: true, rawText: true, city: true, accessMode: true, publicationTheme: true,
        category: { select: { name: true, theme: true } },
      },
    });
    if (!lead) return null;

    const availableAt = new Date(now.getTime() + CLAIM_MS);
    const data = { status: 'SENDING', availableAt, lastError: null };
    await tx.telegramDelivery.upsert({
      where: { chatId_leadId: { chatId, leadId: lead.id } },
      create: { chatId, leadId: lead.id, ...data }, update: data,
    });
    return { lead, availableAt };
  });
}

export async function publishNextTelegramLead() {
  const config = await readTelegramPublishingConfig();
  if (!config.enabled || !isTelegramBotToken(config.token) || !isTelegramGroupId(config.chatId)) return;
  const origin = getAppOrigin();
  const claim = await claimPublication(config.chatId, config.themes);
  if (!claim) return;

  const message = telegramPublicationMessage(claim.lead, origin);
  let failure: TelegramPublishError | null = null;
  try {
    await sendTelegramPublication(config.token, config.chatId, message.text, message.button);
  } catch (error) {
    failure = error instanceof TelegramPublishError ? error : new TelegramPublishError('Не удалось подтвердить отправку.');
  }
  const delay = failure?.retryAfterSeconds;
  await prisma.telegramDelivery.updateMany({
    where: { chatId: config.chatId, leadId: claim.lead.id, status: 'SENDING', availableAt: claim.availableAt },
    data: {
      status: !failure ? 'SENT' : delay ? 'RETRY' : 'UNCERTAIN',
      availableAt: new Date(Date.now() + (failure ? delay ?? 60 : 0) * 1000),
      lastError: failure?.message ?? null,
    },
  });
}

let publisher: ReturnType<typeof setTimeout> | null = null;

export function startTelegramPublisher() {
  if (publisher) return;
  const run = async () => {
    try { await publishNextTelegramLead(); }
    catch { console.error('[TELEGRAM] Ошибка фоновой публикации. Проверьте настройки и подключение к базе.'); }
    publisher = setTimeout(run, INTERVAL_MS);
    publisher.unref();
  };
  publisher = setTimeout(run, INTERVAL_MS);
  publisher.unref();
}
