import type { Prisma } from '@prisma/client';
import { APPLICATION_THEME_SETTING_KEY, isApplicationThemeId, type ApplicationThemeId } from '@/lib/application-theme';

export type PublicationMessenger = 'telegram' | 'max';
export const publicationSettingsLockId = 72416329;
export const publicationThemeRevisionKey = 'instance_env_publication_theme_revision';
export const publicationRuleKey = (messenger: PublicationMessenger) => `instance_env_publication_rule_${messenger}`;

export type PublicationRule = {
  theme: ApplicationThemeId;
  revision: string;
  enabled: boolean;
  chatId: string;
  mode: 'all' | 'selected';
  categoryIds: string[];
  since: string;
};

export type PublicationSettings = {
  theme: ApplicationThemeId | null;
  revision: string;
  categories: { id: string; name: string }[];
  rule: PublicationRule | null;
  paused: boolean;
  legacy: boolean;
  chatId: string;
};

export function parsePublicationRule(value: unknown): PublicationRule | null {
  if (!value || typeof value !== 'object') return null;
  const rule = value as Partial<PublicationRule>;
  if (!isApplicationThemeId(rule.theme) || typeof rule.revision !== 'string' || typeof rule.enabled !== 'boolean'
    || typeof rule.chatId !== 'string' || (rule.mode !== 'all' && rule.mode !== 'selected')
    || !Array.isArray(rule.categoryIds) || !rule.categoryIds.every(id => typeof id === 'string' && id.length > 0 && id.length <= 120)
    || typeof rule.since !== 'string' || !Number.isFinite(Date.parse(rule.since))) return null;
  return rule as PublicationRule;
}

export async function readMessengerPublication(db: {
  setting: { findMany: (args: { where: { key: { in: string[] } }; select: { key: true; value: true } }) => Promise<{ key: string; value: string }[]> };
}, messenger: PublicationMessenger) {
  const key = publicationRuleKey(messenger);
  const rows = await db.setting.findMany({
    where: { key: { in: [APPLICATION_THEME_SETTING_KEY, publicationThemeRevisionKey, key] } },
    select: { key: true, value: true },
  });
  const values = new Map(rows.map(row => [row.key, row.value]));
  const savedTheme = values.get(APPLICATION_THEME_SETTING_KEY);
  const theme = isApplicationThemeId(savedTheme) ? savedTheme : null;
  const revision = values.get(publicationThemeRevisionKey) ?? '';
  const saved = values.get(key);
  let rule: PublicationRule | null = null;
  try { if (saved) rule = parsePublicationRule(JSON.parse(saved)); }
  catch { /* Повреждённая настройка приостанавливает отправку. */ }
  return { theme, revision, rule, current: rule?.theme === theme && rule.revision === revision ? rule : null, legacy: saved === undefined && !revision };
}

export function publicationRuleWhere(rule: PublicationRule): Prisma.LeadWhereInput {
  return {
    createdAt: { gte: new Date(rule.since) },
    ...(rule.mode === 'selected' ? { categoryId: { in: rule.categoryIds } } : {}),
    category: { is: { theme: rule.theme } },
    OR: [{ publicationTheme: rule.theme }, { publicationTheme: null }],
  };
}

export function telegramPublicationFilter(
  context: Awaited<ReturnType<typeof readMessengerPublication>>,
  config: { enabled: boolean; chatId: string; themes: string[] },
): Prisma.LeadWhereInput | null {
  if (context.current) {
    return context.current.enabled && context.current.chatId === config.chatId ? publicationRuleWhere(context.current) : null;
  }
  const { theme } = context;
  if (!context.legacy || !config.enabled || !theme || (config.themes.length && !config.themes.includes(theme))) return null;
  return {
    category: { is: { theme } },
    OR: [{ publicationTheme: theme }, { publicationTheme: null }],
  };
}
