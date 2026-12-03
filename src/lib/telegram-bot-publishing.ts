import 'server-only';

import { FormData } from 'undici';
import { fetchTelegramBot, TelegramTransportError, type TelegramBotMethod } from '@/lib/auth/telegram-http';
import { cleanLeadText } from '@/lib/lead-content';
import { knownLeadCity } from '@/lib/lead-location';
import { redactContactInfo, removeNewsContacts } from '@/lib/redact-contact';
import { isTelegramBotToken, isTelegramEmojiId, isTelegramGroupId } from '@/lib/telegram-publishing-settings';
import { DEFAULT_BRANDING } from '@/lib/branding';
import { publicationPath } from '@/lib/publication-links';

const MESSAGE_LIMIT = 4096;
const CAPTION_LIMIT = 1024;
const PHOTO_REJECTION = /^Bad Request: (?:IMAGE_PROCESS_FAILED|PHOTO_INVALID_DIMENSIONS|PHOTO_EXT_INVALID|PHOTO_CONTENT_TYPE_INVALID|PHOTO_SAVE_FILE_INVALID|FILE_TOO_BIG|file is too big|not enough rights to send photos to the chat)$/i;

export class TelegramPublishError extends Error {
  constructor(message: string, readonly retryAfterSeconds: number | null = null) {
    super(message);
  }
}

class TelegramPhotoRejectedError extends TelegramPublishError {}
class TelegramPublicationRejectedError extends TelegramPublishError {}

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

export function telegramPublicationMessage(lead: Publication, origin: string, appName = DEFAULT_BRANDING.name, speechEnabled = true, appEmojiId = '') {
  const isPublic = lead.accessMode === 'PUBLIC';
  const isNews = isPublic && (lead.publicationTheme ?? lead.category.theme) === 'news';
  const prepare = isPublic ? isNews ? removeNewsContacts : (text: string) => text.trim() : redactContactInfo;
  const originalTitle = prepare(lead.title).replace(/\s+/gu, ' ').trim();
  const title = truncate(originalTitle, 180) || (isNews ? 'Новость' : 'Объявление');
  let description = prepare(cleanLeadText(lead.rawText)).trim();
  const firstLine = description.split('\n', 1)[0];
  const normalizeHeading = (line: string) => line.replace(/\s+/gu, ' ').trim().replace(/[:.!?…]+$/u, '').trimEnd();
  if (originalTitle && normalizeHeading(firstLine) === normalizeHeading(originalTitle)) {
    description = description.slice(firstLine.length).trimStart();
  }
  const city = knownLeadCity(lead.city);
  const header = [title, truncate(lead.category.name, 100), city && truncate(prepare(city), 100)].filter(Boolean).join('\n');
  const brand = truncate(appName.replace(/\s+/gu, ' '), 80) || DEFAULT_BRANDING.name;
  const appHeading = `${isNews ? '🗞️' : '🔷'} Официальное приложение «${brand}»`;
  const benefits = isNews ? 'Сохраняйте новости и управляйте подписками.'
    : isPublic ? 'Сохраняйте публикации и управляйте подписками.'
    : 'В карточке доступны подробности, условия получения контакта и подписки.';
  const invitation = `${speechEnabled ? 'Читайте и слушайте полный текст.' : 'Читайте полный текст.'} ${benefits}`;
  const formatBody = (limit: number, newline = '\n') => {
    const normalizeLines = (text: string) => text.replace(/\r\n?|\n/g, newline);
    const prefix = normalizeLines(header);
    const paragraphs = normalizeLines(description);
    const separator = newline.repeat(2);
    const suffix = `${separator}${appHeading}${newline}${invitation}`;
    const space = limit - prefix.length - suffix.length - separator.length;
    const body = paragraphs.length > space ? truncate(paragraphs, space) : paragraphs;
    const content = prefix + (body ? separator + body : '');
    return {
      text: content + suffix,
      entities: [
        { type: 'bold', offset: 0, length: title.length },
        { type: 'bold', offset: content.length + separator.length, length: appHeading.length },
      ],
    };
  };
  const text = formatBody(MESSAGE_LIMIT);
  const caption = formatBody(CAPTION_LIMIT, '\r\n');
  return {
    text: text.text,
    caption: caption.text,
    entities: text.entities,
    captionEntities: caption.entities,
    button: { text: isNews ? 'Открыть новость' : 'Открыть приложение', url: new URL(publicationPath(lead.id), origin).href, ...(speechEnabled ? {} : { style: 'primary' }) },
    speechButton: speechEnabled ? { text: '🔊 Озвучка', url: new URL(publicationPath(lead.id, true), origin).href, style: 'primary' } : null,
    appEmojiId: isTelegramEmojiId(appEmojiId) ? appEmojiId : '',
  };
}

async function callTelegramBot<Result>(
  token: string, method: TelegramBotMethod, body: object, signal = AbortSignal.timeout(8_000),
): Promise<Result | undefined> {
  const isSending = method === 'sendMessage' || method === 'sendPhoto';
  let response: Awaited<ReturnType<typeof fetchTelegramBot>>;
  try {
    response = await fetchTelegramBot(token, method, body, signal);
  } catch (error) {
    if (error instanceof TelegramTransportError) {
      if (!isSending || error.requestNotSent) {
        throw new TelegramPublishError(error.message, error.requestNotSent ? 60 : null);
      }
      // После сетевого сбоя Telegram мог принять сообщение. Не повторяем отправку вслепую.
      throw new TelegramPublishError(`${error.message} Telegram не подтвердил отправку. Проверьте сообщения в чате.`);
    }
    if (!isSending) throw new TelegramPublishError('Сервер Smart Leads не получил ответ от Telegram Bot API.');
    throw new TelegramPublishError('Telegram не подтвердил отправку. Проверьте сообщения в чате.');
  }
  const data = await response.json().catch(() => null) as {
    ok?: boolean; result?: Result; description?: unknown; parameters?: { retry_after?: number };
  } | null;
  if (response.ok && data?.ok === true) return data.result;
  if (response.status === 429) {
    const retry = data?.parameters?.retry_after;
    const wait = typeof retry === 'number' && Number.isFinite(retry) ? Math.min(86_400, Math.max(4, Math.ceil(retry))) : 60;
    throw new TelegramPublishError('Telegram ограничил частоту отправки.', wait);
  }
  if ([400, 401, 403, 404].includes(response.status)) {
    if (method === 'sendPhoto' && response.status === 400 && data?.ok === false
      && typeof data.description === 'string' && PHOTO_REJECTION.test(data.description)) {
      throw new TelegramPhotoRejectedError('Telegram отклонил фотографию.');
    }
    if (response.status === 401 || method === 'getMe') {
      throw new TelegramPublishError('Telegram отклонил токен бота. Проверьте токен в BotFather.', 60);
    }
    if (!isSending || response.status === 403) {
      throw new TelegramPublishError('У бота нет доступа к чату. Проверьте ID и права бота в группе или канале.', 60);
    }
    if (response.status === 400 && data?.ok === false) {
      throw new TelegramPublicationRejectedError('Telegram отклонил публикацию. Проверьте токен, ID чата и права бота.', 60);
    }
    throw new TelegramPublishError('Telegram отклонил публикацию. Проверьте токен, ID чата и права бота.', 60);
  }
  if (!isSending) throw new TelegramPublishError('Telegram Bot API не подтвердил проверку. Повторите её позже.');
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

async function sendTelegramMessage(token: string, method: 'sendMessage' | 'sendPhoto', body: object, signal?: AbortSignal) {
  const result = await callTelegramBot<{ message_id?: number }>(token, method, body, signal);
  if (!Number.isInteger(result?.message_id)) throw new TelegramPublishError('Telegram не подтвердил отправку. Проверьте сообщения в чате.');
}

export async function sendTelegramPublication(
  token: string, chatId: string, message: string | ReturnType<typeof telegramPublicationMessage>, photo?: Blob,
) {
  if (!isTelegramBotToken(token) || !isTelegramGroupId(chatId)) {
    throw new TelegramPublishError('Укажите токен бота и ID группы или канала Telegram.', 60);
  }
  const linkPreview = { is_disabled: true };
  if (typeof message === 'string') {
    await sendTelegramMessage(token, 'sendMessage', { chat_id: chatId, text: message, link_preview_options: linkPreview });
    return;
  }

  const keyboard = (emojiId: string) => {
    const openButton = { ...message.button, ...(emojiId ? { icon_custom_emoji_id: emojiId } : {}) };
    return { inline_keyboard: [message.speechButton ? [openButton, message.speechButton] : [openButton]] };
  };
  const sendWithKeyboard = async (send: (markup: ReturnType<typeof keyboard>) => Promise<void>) => {
    try {
      await send(keyboard(message.appEmojiId));
    } catch (error) {
      // Повтор возможен только после явного отказа Telegram принять сообщение с иконкой.
      if (!message.appEmojiId || !(error instanceof TelegramPublicationRejectedError)) throw error;
      await send(keyboard(''));
    }
  };

  if (photo) {
    try {
      await sendWithKeyboard(markup => {
        const form = new FormData();
        form.set('chat_id', chatId);
        form.set('photo', photo, `photo.${photo.type === 'image/jpeg' ? 'jpg' : photo.type.slice('image/'.length)}`);
        form.set('caption', message.caption);
        form.set('caption_entities', JSON.stringify(message.captionEntities));
        form.set('reply_markup', JSON.stringify(markup));
        return sendTelegramMessage(token, 'sendPhoto', form, AbortSignal.timeout(15_000));
      });
      return;
    } catch (error) {
      // Текстовую версию отправляем только после явного отказа Telegram принять фотографию.
      if (!(error instanceof TelegramPhotoRejectedError)) throw error;
    }
  }
  await sendWithKeyboard(markup => sendTelegramMessage(token, 'sendMessage', {
    chat_id: chatId, text: message.text, entities: message.entities, reply_markup: markup, link_preview_options: linkPreview,
  }));
}
