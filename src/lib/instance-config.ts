import 'server-only';

import { prisma } from '@/lib/prisma';
import { decryptInstanceValue, encryptInstanceValue } from '@/lib/instance-secrets';
import { TELEGRAM_PUBLISH_FIELDS, isTelegramBotToken, isTelegramEmojiId, isTelegramGroupId, parseTelegramThemes } from '@/lib/telegram-publishing-settings';

export const INSTANCE_FIELDS = [
  'MAX_BOT_TOKEN', 'MAX_BOT_USERNAME', 'MAX_WEBHOOK_SECRET',
  'TELEGRAM_CLIENT_ID', 'TELEGRAM_CLIENT_SECRET',
  ...TELEGRAM_PUBLISH_FIELDS,
  'YOOKASSA_SHOP_ID', 'YOOKASSA_SECRET_KEY', 'YOOKASSA_VAT_CODE',
  'LEGAL_OPERATOR_TYPE', 'LEGAL_DOCUMENT_VERSION', 'LEGAL_EFFECTIVE_DATE',
  'LEGAL_OPERATOR_NAME', 'LEGAL_TAX_ID', 'LEGAL_REGISTRATION_ID',
  'LEGAL_ADDRESS', 'LEGAL_EMAIL', 'LEGAL_SUPPORT_EMAIL',
] as const;

export type InstanceField = typeof INSTANCE_FIELDS[number];
export const INSTANCE_SECRET_FIELDS = new Set<InstanceField>([
  'MAX_BOT_TOKEN', 'MAX_WEBHOOK_SECRET', 'TELEGRAM_CLIENT_SECRET', 'TELEGRAM_BOT_TOKEN', 'YOOKASSA_SECRET_KEY',
]);
const PREFIX = 'instance_env_';

function masterSecret(): string {
  return process.env.AUTH_SESSION_SECRET || '';
}

export function isInstanceSettingKey(key: string): boolean {
  return key.startsWith(PREFIX);
}

export function validateInstanceValue(field: InstanceField, raw: string): string {
  const value = raw.trim();
  if (value.length > 2000 || /[\u0000-\u001f\u007f]/.test(value)) throw new Error('Некорректное значение');
  if (!value) return '';
  switch (field) {
    case 'MAX_BOT_USERNAME':
      if (!/^[A-Za-z0-9_][A-Za-z0-9_-]{1,63}$/.test(value)) throw new Error('Никнейм MAX укажите без @');
      break;
    case 'MAX_WEBHOOK_SECRET':
      if (!/^[A-Za-z0-9_-]{5,256}$/.test(value)) throw new Error('Секрет webhook MAX: 5–256 латинских букв, цифр, _ или -');
      break;
    case 'TELEGRAM_CLIENT_ID':
    case 'YOOKASSA_SHOP_ID':
      if (!/^\d{1,32}$/.test(value)) throw new Error('Укажите числовой ID');
      break;
    case 'TELEGRAM_CLIENT_SECRET':
      if (value.length < 16 || value.length > 512) throw new Error('Client Secret Telegram слишком короткий или длинный');
      break;
    case 'TELEGRAM_BOT_TOKEN':
      if (!isTelegramBotToken(value)) throw new Error('Укажите токен Telegram-бота из BotFather.');
      break;
    case 'TELEGRAM_PUBLISH_CHAT_ID':
      if (!isTelegramGroupId(value)) throw new Error('Укажите отрицательный числовой ID группы или канала Telegram.');
      break;
    case 'TELEGRAM_PUBLISH_EMOJI_ID':
      if (!isTelegramEmojiId(value)) throw new Error('Укажите числовой ID пользовательского эмодзи Telegram.');
      break;
    case 'TELEGRAM_PUBLISH_THEMES':
      return parseTelegramThemes(value).join(',');
    case 'TELEGRAM_PUBLISH_ENABLED':
      if (value !== 'true' && value !== 'false') throw new Error('Некорректное состояние автопубликации Telegram.');
      break;
    case 'YOOKASSA_VAT_CODE':
      if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 12) throw new Error('Код НДС ЮKassa должен быть от 1 до 12');
      break;
    case 'LEGAL_OPERATOR_TYPE':
      if (!['COMPANY', 'SOLE_PROPRIETOR', 'SELF_EMPLOYED'].includes(value)) throw new Error('Неизвестный тип оператора');
      break;
    case 'LEGAL_TAX_ID':
      if (!/^(?:\d{10}|\d{12})$/.test(value)) throw new Error('ИНН должен содержать 10 или 12 цифр');
      break;
    case 'LEGAL_REGISTRATION_ID':
      if (!/^(?:\d{13}|\d{15})$/.test(value)) throw new Error('ОГРН/ОГРНИП должен содержать 13 или 15 цифр');
      break;
    case 'LEGAL_EMAIL':
    case 'LEGAL_SUPPORT_EMAIL':
      if (!/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(value)) throw new Error('Укажите корректный email');
      break;
    default:
      break;
  }
  return value;
}

/** Загружает настройки перед обслуживанием запросов; переменные Coolify остаются резервом. */
export async function loadInstanceConfig(): Promise<void> {
  const rows = await prisma.setting.findMany({
    where: { key: { startsWith: PREFIX } },
    select: { key: true, value: true },
  });
  for (const row of rows) {
    const field = row.key.slice(PREFIX.length) as InstanceField;
    if (!INSTANCE_FIELDS.includes(field)) continue;
    process.env[field] = decryptInstanceValue(row.value, masterSecret());
  }
}

export async function saveInstanceConfig(field: InstanceField, value: string): Promise<void> {
  const normalized = validateInstanceValue(field, value);
  if (field === 'TELEGRAM_PUBLISH_ENABLED' && normalized === 'true') {
    const config = await readTelegramPublishingConfig();
    if (!isTelegramBotToken(config.token) || !isTelegramGroupId(config.chatId)) {
      throw new Error('Укажите и сохраните токен бота и ID чата перед включением автопубликации.');
    }
  }
  const encrypted = encryptInstanceValue(normalized, masterSecret());
  await prisma.setting.upsert({
    where: { key: PREFIX + field },
    create: { key: PREFIX + field, value: encrypted },
    update: { value: encrypted },
  });
  process.env[field] = normalized;
}

/** Считывает актуальные настройки независимо от процесса, который их сохранил. */
async function readInstanceValues<T extends InstanceField>(fields: readonly T[]): Promise<Record<T, string>> {
  const rows = await prisma.setting.findMany({
    where: { key: { in: fields.map(field => PREFIX + field) } },
    select: { key: true, value: true },
  });
  const saved = new Map(rows.map(row => [row.key, row.value]));
  return Object.fromEntries(fields.map(field => {
    const value = saved.get(PREFIX + field);
    return [field, (value === undefined ? process.env[field] ?? '' : decryptInstanceValue(value, masterSecret())).trim()];
  })) as Record<T, string>;
}

export async function readMaxLoginConfig() {
  const { MAX_BOT_TOKEN, MAX_BOT_USERNAME } = await readInstanceValues(['MAX_BOT_TOKEN', 'MAX_BOT_USERNAME']);
  const username = MAX_BOT_USERNAME.replace(/^@/, '');
  return {
    token: MAX_BOT_TOKEN,
    username: /^[A-Za-z0-9_][A-Za-z0-9_-]{1,63}$/.test(username) ? username : '',
  };
}

export async function readTelegramPublishingConfig() {
  const fields = await readInstanceValues(TELEGRAM_PUBLISH_FIELDS);
  return {
    enabled: fields.TELEGRAM_PUBLISH_ENABLED === 'true',
    token: fields.TELEGRAM_BOT_TOKEN,
    chatId: fields.TELEGRAM_PUBLISH_CHAT_ID,
    themes: parseTelegramThemes(fields.TELEGRAM_PUBLISH_THEMES),
    appEmojiId: isTelegramEmojiId(fields.TELEGRAM_PUBLISH_EMOJI_ID) ? fields.TELEGRAM_PUBLISH_EMOJI_ID : '',
  };
}

export function publicInstanceConfig(): Record<string, { value: string; configured: boolean }> {
  return Object.fromEntries(INSTANCE_FIELDS.map(field => {
    const value = process.env[field] || '';
    return [field, { value: INSTANCE_SECRET_FIELDS.has(field) ? '' : value, configured: Boolean(value) }];
  }));
}
