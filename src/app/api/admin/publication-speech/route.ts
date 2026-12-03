import { NextResponse } from 'next/server';
import { adminGuard } from '@/lib/auth/admin-guard';
import { readBoundedJson } from '@/lib/bounded-json';
import { prisma } from '@/lib/prisma';
import { readPublicationSpeechEnabled } from '@/lib/publication-speech-config';
import { PUBLICATION_SPEECH_SETTING_KEY } from '@/lib/publication-speech-settings';
import { isSameAppOrigin } from '@/lib/same-app-origin';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

export async function GET() {
  const denied = await adminGuard();
  if (denied) return denied;
  try {
    return NextResponse.json({ enabled: await readPublicationSpeechEnabled() }, { headers });
  } catch {
    return NextResponse.json({ error: 'Не удалось загрузить настройку озвучки.' }, { status: 503, headers });
  }
}

export async function POST(request: Request) {
  const denied = await adminGuard();
  if (denied) return denied;
  if (!isSameAppOrigin(request)) {
    return NextResponse.json({ error: 'Запрос с другого сайта запрещён' }, { status: 403, headers });
  }

  let enabled: unknown;
  try {
    const body = await readBoundedJson(request, 1024) as { enabled?: unknown } | null;
    enabled = body?.enabled;
  } catch {
    return NextResponse.json({ error: 'Некорректная настройка озвучки.' }, { status: 400, headers });
  }
  if (typeof enabled !== 'boolean') {
    return NextResponse.json({ error: 'Некорректная настройка озвучки.' }, { status: 400, headers });
  }

  try {
    const value = String(enabled);
    await prisma.setting.upsert({
      where: { key: PUBLICATION_SPEECH_SETTING_KEY },
      create: { key: PUBLICATION_SPEECH_SETTING_KEY, value },
      update: { value },
    });
    return NextResponse.json({ enabled }, { headers });
  } catch {
    return NextResponse.json({ error: 'Не удалось сохранить настройку озвучки.' }, { status: 503, headers });
  }
}
