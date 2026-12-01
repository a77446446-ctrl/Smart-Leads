import 'server-only';

import { cleanLeadText } from '@/lib/lead-content';
import { knownLeadCity } from '@/lib/lead-location';
import { redactContactInfo, removeNewsContacts } from '@/lib/redact-contact';
import { isTelegramBotToken, isTelegramGroupId } from '@/lib/telegram-publishing-settings';

const MESSAGE_LIMIT = 4096;
const BEFORE_SEND_ERRORS = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

export class TelegramPublishError extends Error {
  constructor(message: string, readonly retryAfterSeconds: number | null = null) {
    super(message);
  }
}

type TelegramBotMethod = 'sendMessage' | 'getMe' | 'getChat' | 'getChatMember';

type Publication = {
  id: string;
  title: string;
  rawText: string;
  city: string;
  accessMode: string;
  publicationTheme: string | null;
  category: { name: string; theme: string | null };
};

function truncate(text: string, limit: number) {
  if (text.length <= limit) return text;
  return text.slice(0, limit - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd() + '…';
}

export function telegramPublicationMessage(lead: Publication, origin: string) {
  const isPublic = lead.accessMode === 'PUBLIC';
  const isNews = isPublic && (lead.publicationTheme ?? lead.category.theme) === 'news';
  const prepare = isPublic ? isNews ? removeNewsContacts : (text: string) => text.trim() : redactContactInfo;
  const title = truncate(prepare(lead.title), 180) || (isNews ? 'Новость' : 'Объявление');
  let description = prepare(cleanLeadText(lead.rawText));
  if (description === title || description.startsWith(title + '\n')) description = description.slice(title.length).trim();
  const city = knownLeadCity(lead.city);
  const header = [title, truncate(lead.category.name, 100), city && truncate(prepare(city), 100)].filter(Boolean).join('\n');
  const footer = isPublic ? '' : '\n\nКонтакт доступен в Smart Leads.';
  const notice = '\n\nПолный текст доступен в Smart Leads.';
  const space = MESSAGE_LIMIT - header.length - footer.length - 2;
  const body = description.length > space ? truncate(description, space - notice.length) + notice : description;
  const url = new URL('/dashboard', origin);
  url.searchParams.set('lead', lead.id);
  return {
    text: header + (body ? '\n\n' + body : '') + footer,
    button: { text: isNews ? 'Открыть новость' : 'Открыть в Smart Leads', url: url.href },
  };
}

async function callTelegramBot<Result>(
  token: string, method: TelegramBotMethod, body: object, signal = AbortSignal.timeout(8_000),
): Promise<Result | undefined> {
  let response: Response;
  try {
    response = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      signal, redirect: 'error', cache: 'no-store',
    });
  } catch (error) {
    if (method !== 'sendMessage') throw new TelegramPublishError('Сервер Smart Leads не получил ответ от Telegram Bot API. Проверьте доступ сервера к api.telegram.org.');
    const cause = error instanceof Error ? error.cause as { code?: string } | undefined : undefined;
    if (cause?.code && BEFORE_SEND_ERRORS.has(cause.code)) {
      throw new TelegramPublishError('Не удалось подключиться к Telegram. Попробуем снова.', 60);
    }
    // После сетевого сбоя Telegram мог принять сообщение. Не повторяем отправку вслепую.
    throw new TelegramPublishError('Telegram не подтвердил отправку. Проверьте сообщения в чате.');
  }
  const data = await response.json().catch(() => null) as {
    ok?: boolean; result?: Result; parameters?: { retry_after?: number };
  } | null;
  if (response.ok && data?.ok === true) return data.result;
  if (response.status === 429) {
    const retry = data?.parameters?.retry_after;
    const wait = typeof retry === 'number' && Number.isFinite(retry) ? Math.min(86_400, Math.max(4, Math.ceil(retry))) : 60;
    throw new TelegramPublishError('Telegram ограничил частоту отправки.', wait);
  }
  if ([400, 401, 403, 404].includes(response.status)) {
    if (response.status === 401 || method === 'getMe') {
      throw new TelegramPublishError('Telegram отклонил токен бота. Проверьте токен в BotFather.', 60);
    }
    if (method !== 'sendMessage' || response.status === 403) {
      throw new TelegramPublishError('У бота нет доступа к чату. Проверьте ID и права бота в группе или канале.', 60);
    }
    throw new TelegramPublishError('Telegram отклонил публикацию. Проверьте токен, ID чата и права бота.', 60);
  }
  if (method !== 'sendMessage') throw new TelegramPublishError('Telegram Bot API не подтвердил проверку. Повторите её позже.');
  if (data?.ok === false) throw new TelegramPublishError('Telegram временно отклонил публикацию.', 60);
  throw new TelegramPublishError('Telegram не подтвердил отправку. Проверьте сообщения в чате.');
}

export async function checkTelegramPublicationAccess(token: string, chatId: string) {
  if (!isTelegramBotToken(token) || !isTelegramGroupId(chatId)) {
    throw new TelegramPublishError('Сначала сохраните токен бота и ID группы или канала.');
  }

  const signal = AbortSignal.timeout(8_000);
  const bot = await callTelegramBot<{ id: number; username: string }>(token, 'getMe', {}, signal);
  if (!bot || !Number.isSafeInteger(bot.id) || !bot.username) {
    throw new TelegramPublishError('Telegram не подтвердил данные бота.');
  }
  const chat = await callTelegramBot<{
    title: string; type: string; permissions?: { can_send_messages?: boolean };
  }>(token, 'getChat', { chat_id: chatId }, signal);
  if (!chat?.title || !['group', 'supergroup', 'channel'].includes(chat.type)) {
    throw new TelegramPublishError('Telegram не подтвердил данные группы или канала.');
  }
  const member = await callTelegramBot<{
    status: string; can_post_messages?: boolean; is_member?: boolean; can_send_messages?: boolean;
  }>(token, 'getChatMember', { chat_id: chatId, user_id: bot.id }, signal);
  if (!member?.status) throw new TelegramPublishError('Telegram не подтвердил права бота.');

  const isAdmin = member.status === 'administrator';
  const canPublish = chat.type === 'channel'
    ? isAdmin && member.can_post_messages === true
    : isAdmin || (member.status === 'member' && chat.permissions?.can_send_messages === true)
      || (member.status === 'restricted' && member.is_member === true && member.can_send_messages === true);
  if (member.status !== 'creator' && !canPublish) {
    const requiredPermission = chat.type === 'channel' ? 'право публикации в канале' : 'право отправлять сообщения в группе';
    throw new TelegramPublishError(`Дайте боту @${bot.username} ${requiredPermission} «${chat.title}».`);
  }
  return { botUsername: bot.username, chatTitle: chat.title };
}

export async function sendTelegramPublication(
  token: string, chatId: string, text: string, button?: { text: string; url: string },
) {
  if (!isTelegramBotToken(token) || !isTelegramGroupId(chatId)) {
    throw new TelegramPublishError('Укажите токен бота и ID группы или канала Telegram.', 60);
  }
  const result = await callTelegramBot<{ message_id?: number }>(token, 'sendMessage', {
    chat_id: chatId,
    text,
    link_preview_options: { is_disabled: true },
    ...(button ? { reply_markup: { inline_keyboard: [[button]] } } : {}),
  });
  if (!Number.isInteger(result?.message_id)) {
    throw new TelegramPublishError('Telegram не подтвердил отправку. Проверьте сообщения в чате.');
  }
}
