import 'server-only';
import { cache } from 'react';
import { prisma } from '@/lib/prisma';
import { BRANDING_SETTING_KEY, brandingFromStorage, DEFAULT_BRANDING } from '@/lib/branding';
import { APPLICATION_THEME_SETTING_KEY, APPLICATION_THEMES } from '@/lib/application-theme';

/** Один запрос на серверный рендер; изменение бренда видно со следующего запроса. */
export const getBranding = cache(async () => {
  if (!process.env.DATABASE_URL) return { ...DEFAULT_BRANDING };
  try {
    const row = await prisma.setting.findUnique({ where: { key: BRANDING_SETTING_KEY }, select: { value: true } });
    return brandingFromStorage(row?.value);
  } catch {
    console.error('[БРЕНД] Настройки временно недоступны');
    return { ...DEFAULT_BRANDING };
  }
});

/** Возвращает отображаемое название текущей темы приложения, если она выбрана в настройках. */
export const getActiveThemeName = cache(async (): Promise<string | null> => {
  if (!process.env.DATABASE_URL) return null;
  try {
    const row = await prisma.setting.findUnique({ where: { key: APPLICATION_THEME_SETTING_KEY }, select: { value: true } });
    const theme = APPLICATION_THEMES.find((item) => item.id === row?.value);
    return theme?.name ?? null;
  } catch {
    console.error('[ТЕМА] Настройка темы временно недоступна');
    return null;
  }
});
