import { isApplicationThemeId, type ApplicationThemeId } from '@/lib/application-theme';

export const TELEGRAM_PUBLISH_FIELDS = [
  'TELEGRAM_BOT_TOKEN', 'TELEGRAM_PUBLISH_CHAT_ID', 'TELEGRAM_PUBLISH_THEMES', 'TELEGRAM_PUBLISH_ENABLED',
  'TELEGRAM_PUBLISH_EMOJI_ID',
] as const;

export function isTelegramBotToken(value: string) {
  return /^\d{1,20}:[A-Za-z0-9_-]{20,128}$/.test(value);
}

export function isTelegramGroupId(value: string) {
  return /^-[1-9]\d{0,15}$/.test(value) && Math.abs(Number(value)) < 2 ** 52;
}

export function isTelegramEmojiId(value: string) {
  return /^[1-9]\d{0,19}$/.test(value);
}

export function parseTelegramThemes(value: string): ApplicationThemeId[] {
  if (!value) return [];
  const themes = value.split(',');
  if (!themes.every(isApplicationThemeId)) throw new Error('Выберите темы Telegram из списка.');
  return [...new Set(themes)];
}
