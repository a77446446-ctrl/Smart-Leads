import { NextResponse } from 'next/server';
import { adminGuard } from '@/lib/auth/admin-guard';
import { readBoundedJson } from '@/lib/bounded-json';
import { readTelegramPublishingConfig } from '@/lib/instance-config';
import { publicationRuleKey, publicationSettingsLockId, readMessengerPublication, type PublicationRule, type PublicationSettings } from '@/lib/messenger-publication';
import { prisma } from '@/lib/prisma';
import { isSameAppOrigin } from '@/lib/same-app-origin';
import { isTelegramBotToken, isTelegramGroupId } from '@/lib/telegram-publishing-settings';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'private, no-store' };
const telegram = 'telegram';

export async function GET(request: Request) {
  const denied = await adminGuard();
  if (denied) return denied;
  if (new URL(request.url).searchParams.get('messenger') !== telegram) {
    return NextResponse.json({ error: 'Настройки этого мессенджера недоступны.' }, { status: 404, headers });
  }
  try {
    const [context, config] = await Promise.all([readMessengerPublication(prisma, telegram), readTelegramPublishingConfig()]);
    const { theme, revision, current } = context;
    const categories = theme ? await prisma.category.findMany({ where: { theme }, orderBy: { name: 'asc' }, select: { id: true, name: true } }) : [];
    const legacy = Boolean(context.legacy && theme && config.enabled && (!config.themes.length || config.themes.includes(theme)));
    const paused = Boolean((context.rule?.enabled && !current) || (current?.enabled && current.chatId !== config.chatId)
      || (!context.rule && !context.legacy && config.enabled));
    return NextResponse.json({ theme, revision, categories, rule: current, paused, legacy, chatId: config.chatId } satisfies PublicationSettings, { headers });
  } catch {
    return NextResponse.json({ error: 'Не удалось загрузить настройки публикации.' }, { status: 503, headers });
  }
}

export async function POST(request: Request) {
  const denied = await adminGuard();
  if (denied) return denied;
  if (new URL(request.url).searchParams.get('messenger') !== telegram) {
    return NextResponse.json({ error: 'Настройки этого мессенджера недоступны.' }, { status: 404, headers });
  }
  if (!isSameAppOrigin(request)) return NextResponse.json({ error: 'Запрос с другого сайта запрещён.' }, { status: 403, headers });
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return NextResponse.json({ error: 'Ожидался JSON.' }, { status: 415, headers });
  }
  let input: Partial<PublicationRule>;
  try { input = await readBoundedJson(request, 32_768) as Partial<PublicationRule>; }
  catch (error) {
    return NextResponse.json({ error: 'Некорректный запрос.' }, { status: error instanceof RangeError ? 413 : 400, headers });
  }
  if (!input || typeof input.enabled !== 'boolean' || typeof input.chatId !== 'string'
    || (input.mode !== 'all' && input.mode !== 'selected') || !Array.isArray(input.categoryIds)
    || input.categoryIds.some(id => typeof id !== 'string' || id.length > 120 || !id)) {
    return NextResponse.json({ error: 'Проверьте настройки публикации.' }, { status: 400, headers });
  }
  const { enabled, mode, chatId } = input;
  const categoryIds = mode === 'selected' ? [...new Set(input.categoryIds)].sort() : [];

  try {
    const config = await readTelegramPublishingConfig();
    return await prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(${publicationSettingsLockId})`;
      const { theme, revision, current } = await readMessengerPublication(tx, telegram);
      if (!theme || input.theme !== theme || input.revision !== revision || chatId !== config.chatId) {
        return NextResponse.json({ error: 'Тема или канал изменились. Обновите настройки публикации.' }, { status: 409, headers });
      }
      const count = categoryIds.length ? await tx.category.count({ where: { theme, id: { in: categoryIds } } }) : 0;
      if (count !== categoryIds.length) return NextResponse.json({ error: 'Некоторые рубрики уже недоступны. Обновите список.' }, { status: 409, headers });
      if (enabled && (!isTelegramBotToken(config.token) || !isTelegramGroupId(chatId))) {
        return NextResponse.json({ error: 'Сохраните токен бота и ID канала Telegram.' }, { status: 400, headers });
      }
      const unchanged = current && current.chatId === chatId && current.enabled === enabled
        && current.mode === mode && JSON.stringify(current.categoryIds) === JSON.stringify(categoryIds);
      const rule: PublicationRule = {
        theme, revision, chatId, enabled, mode, categoryIds,
        since: unchanged ? current.since : new Date().toISOString(),
      };
      const key = publicationRuleKey(telegram);
      const value = JSON.stringify(rule);
      await tx.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
      return NextResponse.json({ rule }, { headers });
    });
  } catch {
    return NextResponse.json({ error: 'Не удалось сохранить настройки публикации.' }, { status: 503, headers });
  }
}
