import { NextResponse } from 'next/server';
import { AuthenticationError, requireCurrentUser, serializeCurrentUser } from '@/lib/auth/current-user';
import { APPLICATION_THEME_SETTING_KEY, isApplicationThemeId } from '@/lib/application-theme';
import { buildMaxBotLink } from '@/lib/max-bot';
import { prisma } from '@/lib/prisma';
import { PUBLICATION_SPEECH_SETTING_KEY } from '@/lib/publication-speech-settings';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const user = serializeCurrentUser(await requireCurrentUser());
    const settings = await prisma.setting.findMany({
      where: { key: { in: ['maks_monetization_enabled', APPLICATION_THEME_SETTING_KEY, PUBLICATION_SPEECH_SETTING_KEY] } },
      select: { key: true, value: true },
    });
    const map = new Map(settings.map((item) => [item.key, item.value]));
    const monetizationEnabled = map.get('maks_monetization_enabled') !== 'false';
    const rawTheme = map.get(APPLICATION_THEME_SETTING_KEY);
    const applicationTheme = isApplicationThemeId(rawTheme) ? rawTheme : null;
    const publicationSpeechEnabled = map.get(PUBLICATION_SPEECH_SETTING_KEY) !== 'false';
    return NextResponse.json({ ...user, monetizationEnabled, applicationTheme, publicationSpeechEnabled });
  } catch (error) {
    if (error instanceof AuthenticationError) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }
    console.error('[PROFILE]', error);
    return NextResponse.json({ error: 'Не удалось загрузить профиль' }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const currentUser = await requireCurrentUser();
    const parsedBody = await request.json() as unknown;
    if (typeof parsedBody !== 'object' || parsedBody === null || Array.isArray(parsedBody)) {
      return NextResponse.json({ error: 'Некорректное тело запроса' }, { status: 400 });
    }
    const notifyEnabled = (parsedBody as Record<string, unknown>).notifyEnabled;
    if (typeof notifyEnabled !== 'boolean') {
      return NextResponse.json({ error: 'Некорректное значение уведомлений' }, { status: 400 });
    }
    if (notifyEnabled && currentUser.maxId === null) {
      return NextResponse.json({ error: 'Уведомления MAX доступны после входа через MAX' }, { status: 409 });
    }
    const updateData: any = { notifyEnabled };
    if (notifyEnabled && !currentUser.botStartedAt) {
      updateData.botStartedAt = new Date();
    }

    const user = await prisma.user.update({
      where: { id: currentUser.id },
      data: updateData,
      select: {
        id: true,
        maxId: true,
        name: true,
        role: true,
        balance: true,
        rating: true,
        notifyEnabled: true,
        botStartedAt: true,
        registrationCycle: true,
        createdAt: true,
        externalIdentities: {
          where: { provider: 'TELEGRAM' },
          select: { providerUserId: true },
          take: 1,
        },
      },
    });
    return NextResponse.json(serializeCurrentUser(user));
  } catch (error) {
    if (error instanceof AuthenticationError) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }
    const message = error instanceof Error ? error.message : '';
    if (message.includes('MAX_BOT_USERNAME')) {
      return NextResponse.json({ error: 'MAX Bot не настроен' }, { status: 503 });
    }
    console.error('[PROFILE PATCH]', error);
    return NextResponse.json({ error: 'Не удалось изменить уведомления' }, { status: 500 });
  }
}
