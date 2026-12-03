import { NextResponse } from 'next/server';
import { adminGuard } from '@/lib/auth/admin-guard';
import { readTelegramPublishingConfig } from '@/lib/instance-config';
import { readMessengerPublication, telegramPublicationFilter } from '@/lib/messenger-publication';
import { prisma } from '@/lib/prisma';
import { isSameAppOrigin } from '@/lib/same-app-origin';
import { checkTelegramPublicationAccess, sendTelegramPublication, TelegramPublishError } from '@/lib/telegram-bot-publishing';
import { isTelegramBotToken, isTelegramGroupId } from '@/lib/telegram-publishing-settings';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const denied = await adminGuard();
  if (denied) return denied;

  try {
    const [config, context] = await Promise.all([readTelegramPublishingConfig(), readMessengerPublication(prisma, 'telegram')]);
    const last = config.chatId ? await prisma.telegramDelivery.findFirst({
      where: { chatId: config.chatId }, orderBy: { updatedAt: 'desc' },
      select: { status: true, lastError: true, updatedAt: true },
    }) : null;
    let connection: { ok: boolean; message: string };
    try {
      const { botUsername, chatTitle } = await checkTelegramPublicationAccess(config.token, config.chatId);
      connection = { ok: true, message: `Бот @${botUsername} может публиковать в «${chatTitle}».` };
    } catch (error) {
      connection = {
        ok: false,
        message: error instanceof TelegramPublishError ? error.message : 'Не удалось проверить подключение к Telegram.',
      };
    }
    return NextResponse.json({ enabled: Boolean(telegramPublicationFilter(context, config)), connection, last }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ error: 'Не удалось прочитать состояние публикаций.' }, { status: 503 });
  }
}

export async function POST(request: Request) {
  const denied = await adminGuard();
  if (denied) return denied;
  if (!isSameAppOrigin(request)) return NextResponse.json({ error: 'Запрос с другого сайта запрещён.' }, { status: 403 });

  try {
    const { token, chatId } = await readTelegramPublishingConfig();
    if (!isTelegramBotToken(token) || !isTelegramGroupId(chatId)) {
      return NextResponse.json({ error: 'Сначала сохраните токен бота и ID группы или канала.' }, { status: 400 });
    }
    await sendTelegramPublication(token, chatId, 'Smart Leads подключён. Это пробное сообщение из настроек интеграции.');
    return NextResponse.json({ ok: true });
  } catch (error) {
    return NextResponse.json({ error: error instanceof TelegramPublishError ? error.message : 'Не удалось отправить пробное сообщение.' }, { status: 502 });
  }
}
