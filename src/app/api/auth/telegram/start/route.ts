import { NextResponse } from 'next/server';
import { getAppOrigin } from '@/lib/app-origin';
import { createTelegramLoginRequest, telegramLoginStateCookie } from '@/lib/auth/telegram-oidc';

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
  try {
    const login = createTelegramLoginRequest();
    const response = new URL(request.url).searchParams.get('manual') === '1'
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
    return NextResponse.redirect(new URL('/login?error=telegram_not_configured', getAppOrigin(request.url)));
  }
}
