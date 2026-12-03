import { NextRequest, NextResponse } from 'next/server';
import { getAppOrigin } from '@/lib/app-origin';
import { sessionCookie, verifySessionToken } from '@/lib/auth/session';
import { publicationLoginTarget } from '@/lib/publication-links';

const ADMIN_CRON_PATH = '/api/admin/parser/cron';

function apiError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function middleware(request: NextRequest) {
  if (request.nextUrl.pathname === ADMIN_CRON_PATH) return NextResponse.next();

  const session = await verifySessionToken(request.cookies.get(sessionCookie.name)?.value);
  const isApi = request.nextUrl.pathname.startsWith('/api/');
  if (!session) {
    if (isApi) return apiError('Требуется авторизация через MAX', 401);
    const loginUrl = new URL('/login', getAppOrigin(request.url));
    const { pathname, search } = request.nextUrl;
    loginUrl.searchParams.set('next', publicationLoginTarget(pathname + search) ?? pathname);
    return NextResponse.redirect(loginUrl);
  }

  const pathname = request.nextUrl.pathname;
  const isAdminOnlyPath = pathname.startsWith('/admin') || pathname.startsWith('/api/admin');

  if (isAdminOnlyPath) {
    if (session.role !== 'ADMIN') {
      if (isApi) return apiError('Недостаточно прав', 403);
      return NextResponse.redirect(new URL('/dashboard', getAppOrigin(request.url)));
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    '/consent/:path*',
    '/dashboard/:path*',
    '/my-leads/:path*',
    '/archive/:path*',
    '/profile/:path*',
    '/subscriptions/:path*',
    '/admin/:path*',
    '/api/admin/:path*',
  ],
};
