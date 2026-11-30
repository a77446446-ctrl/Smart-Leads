import { NextRequest, NextResponse } from 'next/server';
import { adminGuard } from '@/lib/auth/admin-guard';
import { readBoundedJson } from '@/lib/bounded-json';
import { prisma } from '@/lib/prisma';
import { isSameAppOrigin } from '@/lib/same-app-origin';
import { SECRET_MASK } from '@/lib/security/secret-mask';
import { DEEPSEEK_COMPLETIONS_URL, DEEPSEEK_MODEL } from '@/lib/ai-analysis-settings';

export const dynamic = 'force-dynamic';
const setting = { key: 'maks_ai_api_key' };

export async function POST(req: NextRequest) {
  const denied = await adminGuard();
  if (denied) return denied;
  if (!isSameAppOrigin(req)) return NextResponse.json({ error: 'Запрос с другого сайта запрещён.' }, { status: 403 });
  if (req.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return NextResponse.json({ error: 'Ожидается запрос в формате JSON.' }, { status: 415 });
  }

  try {
    const parsedBody = await readBoundedJson(req, 4096).catch(() => null);
    if (typeof parsedBody !== 'object' || parsedBody === null || Array.isArray(parsedBody)) {
      return NextResponse.json({ success: false, message: 'Некорректный запрос' }, { status: 400 });
    }

    const { action, apiKey: suppliedKey } = parsedBody as Record<string, unknown>;
    if (action === 'reveal') {
      const apiKey = (await prisma.setting.findUnique({ where: setting }))?.value.trim();
      if (!apiKey || apiKey === SECRET_MASK) return NextResponse.json({ error: 'API-ключ DeepSeek ещё не сохранён.' }, { status: 404 });
      return NextResponse.json({ apiKey }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (action !== undefined && action !== 'verify' && action !== 'connect') {
      return NextResponse.json({ success: false, message: 'Неизвестное действие.' }, { status: 400 });
    }

    let apiKey = typeof suppliedKey === 'string' ? suppliedKey.trim() : '';
    const verifySavedKey = apiKey === SECRET_MASK;
    if (action === 'connect' && verifySavedKey) {
      return NextResponse.json({ success: false, message: 'Введите API-ключ DeepSeek.' }, { status: 400 });
    }
    if (verifySavedKey) {
      apiKey = (await prisma.setting.findUnique({ where: setting }))?.value.trim() || '';
    }
    if (!apiKey || apiKey === SECRET_MASK || apiKey.length > 512) {
      return NextResponse.json({ success: false, message: 'Ключ не указан или имеет некорректную длину' }, { status: 400 });
    }

    const response = await fetch(
      DEEPSEEK_COMPLETIONS_URL,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: DEEPSEEK_MODEL,
          thinking: { type: 'disabled' },
          messages: [{ role: 'user', content: 'Ping' }],
          max_tokens: 5,
        }),
        signal: AbortSignal.timeout(10_000),
        redirect: 'error',
      },
    );

    if (response.ok) {
      if (action === 'connect') {
        await prisma.setting.upsert({ where: setting, create: { ...setting, value: apiKey }, update: { value: apiKey } });
        return NextResponse.json({ success: true, message: 'Ключ проверен и сохранён.' });
      }
      return NextResponse.json({ success: true, message: 'API-ключ подтверждён' });
    }

    const messages: Record<number, string> = {
      400: 'Провайдер отклонил тестовый запрос',
      401: 'Неверный API-ключ',
      402: 'На аккаунте провайдера недостаточно средств',
      429: 'Превышен лимит запросов провайдера',
    };
    return NextResponse.json({
      success: false,
      message: messages[response.status] || `Провайдер вернул ошибку ${response.status}`,
    });
  } catch {
    return NextResponse.json({ success: false, message: 'Не удалось проверить API-ключ' }, { status: 502 });
  }
}
