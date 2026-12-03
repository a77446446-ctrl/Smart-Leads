import { NextResponse } from 'next/server';
import { getAppOrigin } from '@/lib/app-origin';
import { createTelegramLoginRequest, telegramLoginStateCookie } from '@/lib/auth/telegram-oidc';
import { publicationLoginTarget } from '@/lib/publication-links';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function manualTelegramLogin(authorizationUrl: string) {
  const href = authorizationUrl.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  return new NextResponse(`<!doctype html>
<html lang="ru">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Вход через Telegram</title>
  </head>
  <body>
    <main>
      <h1>Вход через Telegram</h1>
      <p><a href="${href}">Открыть страницу Telegram</a></p>
      <p><a href="/login">Вернуться в Smart Leads</a></p>
    </main>
  </body>
</html>`, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    },
  });
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const destination = publicationLoginTarget(searchParams.get('next'));
  try {
    const login = createTelegramLoginRequest(undefined, destination ?? undefined);
    const response = searchParams.get('manual') === '1'
      ? manualTelegramLogin(login.authorizationUrl)
      : NextResponse.redirect(login.authorizationUrl);
    response.headers.set('Cache-Control', 'no-store');
    response.cookies.set(telegramLoginStateCookie.name, login.stateCookie, {
      ...telegramLoginStateCookie.options,
      maxAge: telegramLoginStateCookie.maxAge,
    });
    return response;
  } catch (error) {
    console.error('[TELEGRAM AUTH START]', error instanceof Error ? error.message : error);
    const login = new URL('/login?error=telegram_not_configured', getAppOrigin(request.url));
    if (destination) login.searchParams.set('next', destination);
    return NextResponse.redirect(login);
  }
}
