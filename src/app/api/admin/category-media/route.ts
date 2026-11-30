import { NextResponse } from 'next/server';
import { adminGuard } from '@/lib/auth/admin-guard';
import { prisma } from '@/lib/prisma';
import { readBoundedJson } from '@/lib/bounded-json';
import { isSameAppOrigin } from '@/lib/same-app-origin';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };
export async function POST(request: Request) {
  const denied = await adminGuard();
  if (denied) return denied;
  if (!isSameAppOrigin(request)) return NextResponse.json({ error: 'Запрос с другого сайта запрещён' }, { status: 403, headers });
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return NextResponse.json({ error: 'Ожидался JSON' }, { status: 415, headers });
  let input;
  try {
    input = await readBoundedJson(request, 1024) as { categoryId?: unknown; capturePhotos?: unknown; captureVideos?: unknown; showReactions?: unknown };
    if (input?.showReactions !== undefined && typeof input.showReactions !== 'boolean') throw new Error();
    if (!input || typeof input.categoryId !== 'string' || input.categoryId.length > 100 || typeof input.capturePhotos !== 'boolean' || (input.captureVideos !== undefined && typeof input.captureVideos !== 'boolean')) throw new Error();
  } catch { return NextResponse.json({ error: 'Некорректные настройки медиа' }, { status: 400, headers }); }
  try {
    const result = await prisma.category.updateMany({
      where: { id: input.categoryId as string },
      data: {
        capturePhotos: input.capturePhotos as boolean,
        ...(input.captureVideos === undefined ? {} : { captureVideos: input.captureVideos as boolean }),
        ...(input.showReactions === undefined ? {} : { showReactions: input.showReactions }),
      },
    });
    if (!result.count) return NextResponse.json({ error: 'Категория не найдена' }, { status: 404, headers });
    return NextResponse.json({ capturePhotos: input.capturePhotos, captureVideos: input.captureVideos, showReactions: input.showReactions }, { headers });
  } catch { return NextResponse.json({ error: 'Не удалось сохранить настройку медиа' }, { status: 503, headers }); }
}
