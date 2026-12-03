import { NextRequest, NextResponse } from 'next/server';
import { getAppOrigin } from '@/lib/app-origin';
import { readMaxLoginConfig } from '@/lib/instance-config';
import { publicationLoginTarget } from '@/lib/publication-links';

export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const destination = publicationLoginTarget(request.nextUrl.searchParams.get('next'));
  try {
    const { token, username } = await readMaxLoginConfig();
    if (token && username) {
      const max = new URL(`https://max.ru/${username}?startapp`);
      if (destination) {
        const params = new URL(destination, request.url).searchParams;
        max.searchParams.set('startapp', `${params.has('listen') ? 'listen' : 'lead'}_${params.get('lead')}`);
      }
      return NextResponse.redirect(max, 302);
    }
  } catch {
    console.error('[MAX LOGIN LINK] Не удалось прочитать настройки бота');
  }
  const login = new URL('/login', getAppOrigin(request.url));
  login.searchParams.set('error', 'max_not_configured');
  if (destination) login.searchParams.set('next', destination);
  return NextResponse.redirect(login, 302);
}
