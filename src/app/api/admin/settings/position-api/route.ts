import { NextRequest, NextResponse } from 'next/server';
import { adminGuard } from '@/lib/auth/admin-guard';
import { readBoundedJson } from '@/lib/bounded-json';
import {
  decryptPositionApiConfig,
  encryptPositionApiConfig,
  getPositionApiBalance,
  getPositionApiModels,
  isPositionApiKey,
  isPositionApiModel,
  PositionApiError,
  testPositionApiModel,
} from '@/lib/position-api';
import { prisma } from '@/lib/prisma';
import { isSameAppOrigin } from '@/lib/same-app-origin';
import { POSITION_API_SETTING_KEY } from '@/lib/security/secret-mask';

export const dynamic = 'force-dynamic';
const setting = { key: POSITION_API_SETTING_KEY };

function json(data: object, status = 200) {
  return NextResponse.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function readBalance(apiKey: string) {
  try {
    return { balance: await getPositionApiBalance(apiKey) };
  } catch (error) {
    if (!(error instanceof PositionApiError)) throw error;
    return { balance: null, balanceError: 'Не удалось получить остаток токенов. Попробуйте обновить.' };
  }
}

export async function GET(request?: NextRequest) {
  const denied = await adminGuard();
  if (denied) return denied;

  try {
    const current = await prisma.setting.findUnique({ where: setting, select: { value: true } });
    if (!current) return json({ configured: false, model: null, models: [] });

    let config;
    try {
      config = decryptPositionApiConfig(current.value);
    } catch {
      return json({
        configured: true,
        model: null,
        models: [],
        error: 'Сохранённый ключ не удалось открыть. Введите ключ повторно.',
      });
    }

    if (request?.nextUrl.searchParams.get('balance') === '1') return json(await readBalance(config.apiKey));

    const [catalog, balance] = await Promise.all([
      getPositionApiModels(config.apiKey).then(models => ({ models })).catch((error: unknown) => {
        if (!(error instanceof PositionApiError)) throw error;
        return { models: [], error: error.message };
      }),
      readBalance(config.apiKey),
    ]);
    return json({ configured: true, model: config.model, ...catalog, ...balance });
  } catch {
    return json({ error: 'Не удалось загрузить настройки PositionAPI.' }, 500);
  }
}

export async function POST(request: NextRequest) {
  const denied = await adminGuard();
  if (denied) return denied;
  if (!isSameAppOrigin(request)) return json({ error: 'Запрос с другого сайта запрещён.' }, 403);

  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return json({ error: 'Ожидается запрос в формате JSON.' }, 415);
  }
  const body = await readBoundedJson(request, 4096).catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: 'Некорректный запрос.' }, 400);
  }
  if (body.action !== 'connect' && body.action !== 'save-model' && body.action !== 'test-model') {
    return json({ error: 'Неизвестное действие.' }, 400);
  }

  try {
    if (body.action === 'connect') {
      const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : null;
      if (!isPositionApiKey(apiKey)) return json({ error: 'Введите API-ключ PositionAPI.' }, 400);

      const [models, balance] = await Promise.all([getPositionApiModels(apiKey), readBalance(apiKey)]);
      const value = encryptPositionApiConfig({ apiKey, model: null });
      await prisma.setting.upsert({ where: setting, update: { value }, create: { ...setting, value } });
      return json({ configured: true, model: null, models, ...balance });
    }

    const current = await prisma.setting.findUnique({ where: setting, select: { value: true } });
    if (!current) return json({ error: 'Сначала подключите API-ключ PositionAPI.' }, 409);
    const config = decryptPositionApiConfig(current.value);

    if (body.action === 'test-model') {
      if (!config.model || config.model !== body.model) {
        return json({ error: 'Сохраните выбранную модель перед проверкой.' }, 409);
      }
      const totalTokens = await testPositionApiModel(config.apiKey, config.model);
      return json({ success: true, totalTokens });
    }

    if (!isPositionApiModel(body.model)) return json({ error: 'Выберите модель PositionAPI.' }, 400);
    const models = await getPositionApiModels(config.apiKey);
    if (!models.includes(body.model)) {
      return json({ error: 'Выбранная модель недоступна для этого ключа.' }, 422);
    }

    const value = encryptPositionApiConfig({ ...config, model: body.model });
    const update = await prisma.setting.updateMany({ where: { ...setting, value: current.value }, data: { value } });
    if (!update.count) return json({ error: 'Настройки уже изменились. Обновите страницу.' }, 409);
    return json({ configured: true, model: body.model, models });
  } catch (error) {
    if (error instanceof PositionApiError) return json({ error: error.message }, error.status);
    return json({ error: 'Не удалось обновить настройки PositionAPI.' }, 500);
  }
}
