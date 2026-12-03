import { NextRequest, NextResponse } from 'next/server';
import { getAppOrigin } from '@/lib/app-origin';
import { readMaxLoginConfig } from '@/lib/instance-config';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  try {
    const { token, username } = await readMaxLoginConfig();
    if (token && username) return NextResponse.redirect(`https://max.ru/${username}?startapp`, 302);
  } catch {
    console.error('[MAX LOGIN LINK] Не удалось прочитать настройки бота');
  }
  const login = new URL('/login', getAppOrigin(request.url));
  login.searchParams.set('error', 'max_not_configured');
  return NextResponse.redirect(login, 302);
}
