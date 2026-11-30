import { adminGuard } from '@/lib/auth/admin-guard';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { isSecretSettingKey, POSITION_API_SETTING_KEY, SECRET_MASK } from '@/lib/security/secret-mask';
import { isInstanceSettingKey } from '@/lib/instance-config';
import { APPLICATION_THEME_SETTING_KEY } from '@/lib/application-theme';
import { AI_ENABLED_KEY, AI_PROVIDER_KEY, isAiProvider } from '@/lib/ai-analysis-settings';
import { editableSettingsKeys } from '@/lib/admin-settings-keys';

export const dynamic = 'force-dynamic';

async function readActiveTargetChats() {
  const chats = await prisma.targetChat.findMany({
    where: { active: true, status: 'ACTIVE' },
    select: { url: true, parseAll: true },
  });
  return { id: 'runtime-active-target-chats', key: 'maks_active_target_chats', value: JSON.stringify(chats) };
}

export async function GET(request?: NextRequest) {
  const denied = await adminGuard();
  if (denied) return denied;
  try {
    if (request?.nextUrl.searchParams.get('runtime') === 'true') {
      const [runtimeSettings, activeRun] = await Promise.all([
        prisma.setting.findMany({
          where: { key: { in: ['maks_parsing_chats', 'sync_logs', 'maks_parser_last_run'] } },
          select: { key: true, value: true },
        }),
        prisma.parserLease.findFirst({ where: { id: 'max-parser', lockedUntil: { gt: new Date() } }, select: { id: true } }),
      ]);
      runtimeSettings.push({ key: 'syncing', value: String(Boolean(activeRun)) });
      return NextResponse.json(runtimeSettings, { headers: { 'Cache-Control': 'no-store' } });
    }
    const view = request?.nextUrl.searchParams.get('view');
    if (view === 'target-chats') {
      return NextResponse.json([await readActiveTargetChats()], { headers: { 'Cache-Control': 'no-store' } });
    }
    const [settings, activeTargetChats] = await Promise.all([
      prisma.setting.findMany({ where: { key: view === 'base'
        ? { in: [...editableSettingsKeys, 'sync_logs', 'maks_parser_last_run'] }
        : { not: POSITION_API_SETTING_KEY } } }),
      view === 'base' ? null : readActiveTargetChats(),
    ]);
    const displaySettings = settings.filter((setting) => setting.key !== 'maks_active_target_chats' && setting.key !== APPLICATION_THEME_SETTING_KEY && !isInstanceSettingKey(setting.key));
    if (activeTargetChats) displaySettings.push(activeTargetChats);
    return NextResponse.json(displaySettings.map((setting) =>
      isSecretSettingKey(setting.key) ? { ...setting, value: setting.value.trim() ? SECRET_MASK : '' } : setting,
    ), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('[НАСТРОЙКИ] Ошибка чтения из базы:', error);
    return NextResponse.json({ error: 'Не удалось прочитать настройки из базы' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const denied = await adminGuard();
  if (denied) return denied;
  try {
    const parsedBody = await req.json() as unknown;
    if (typeof parsedBody !== 'object' || parsedBody === null || Array.isArray(parsedBody)) {
      return NextResponse.json({ error: 'Некорректное тело запроса' }, { status: 400 });
    }
    const body = parsedBody as Record<string, unknown>;
    const key = typeof body.key === 'string' ? body.key.trim() : '';
    const value = String(body.value ?? '');
    if (!/^[a-z0-9_]{1,100}$/.test(key) || key === APPLICATION_THEME_SETTING_KEY || isInstanceSettingKey(key) || value.length > 100_000) {
      return NextResponse.json({ error: 'Некорректная настройка' }, { status: 400 });
    }
    if (key === POSITION_API_SETTING_KEY) {
      return NextResponse.json({ error: 'Используйте отдельный раздел PositionAPI' }, { status: 400 });
    }
    if ((key === AI_PROVIDER_KEY && !isAiProvider(value)) || (key === AI_ENABLED_KEY && value !== 'true' && value !== 'false')) {
      return NextResponse.json({ error: 'Некорректная настройка ИИ' }, { status: 400 });
    }
    if (isSecretSettingKey(key) && value === SECRET_MASK) {
      const existing = await prisma.setting.findUnique({ where: { key } });
      return NextResponse.json(existing ? { ...existing, value: SECRET_MASK } : { key, value: '' });
    }

    const setting = await prisma.setting.upsert({
      where: { key },
      update: { value },
      create: { key, value },
    });

    return NextResponse.json(isSecretSettingKey(setting.key) ? { ...setting, value: SECRET_MASK } : setting);
  } catch (error) {
    console.error('Error updating setting:', error);
    return NextResponse.json({ error: 'Failed to update setting' }, { status: 500 });
  }
}
