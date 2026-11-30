import 'server-only';
import { cache } from 'react';
import { prisma } from '@/lib/prisma';
import { BRANDING_SETTING_KEY, brandingFromStorage, DEFAULT_BRANDING } from '@/lib/branding';
import { APPLICATION_THEME_SETTING_KEY, isApplicationThemeId } from '@/lib/application-theme';

export const getBrandingKey = cache(async () => {
  const row = await prisma.setting.findUnique({ where: { key: APPLICATION_THEME_SETTING_KEY }, select: { value: true } });
  return isApplicationThemeId(row?.value) ? BRANDING_SETTING_KEY + '_' + row.value : BRANDING_SETTING_KEY;
});

export async function readBrandingForKey(key: string) {
  const row = await prisma.setting.findUnique({ where: { key }, select: { value: true } });
  return brandingFromStorage(row?.value);
}

export const getBranding = cache(async () => {
  if (!process.env.DATABASE_URL) return { ...DEFAULT_BRANDING };
  try {
    return await readBrandingForKey(await getBrandingKey());
  } catch {
    console.error('[БРЕНД] Настройки временно недоступны');
    return { ...DEFAULT_BRANDING };
  }
});
