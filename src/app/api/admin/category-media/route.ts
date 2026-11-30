import { NextResponse } from 'next/server';
import { adminGuard } from '@/lib/auth/admin-guard';
import { readActiveApplicationTheme } from '@/lib/application-theme';
import { prisma } from '@/lib/prisma';
import { readBoundedJson } from '@/lib/bounded-json';
import { isSameAppOrigin } from '@/lib/same-app-origin';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

type MediaSettingsPayload = {
  categoryId?: unknown;
  categoryIds?: unknown;
  applyToAll?: unknown;
  capturePhotos?: unknown;
  captureVideos?: unknown;
  showReactions?: unknown;
};

export async function POST(request: Request) {
  const denied = await adminGuard();
  if (denied) return denied;
  if (!isSameAppOrigin(request)) return NextResponse.json({ error: 'Запрос с другого сайта запрещён' }, { status: 403, headers });
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return NextResponse.json({ error: 'Ожидался JSON' }, { status: 415, headers });

  let input: MediaSettingsPayload;
  let targetIds: string[] | null = null;
  let applyToAll = false;
  try {
    input = await readBoundedJson(request, 16 * 1024) as MediaSettingsPayload;
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error();
    if (typeof input.capturePhotos !== 'boolean') throw new Error();
    if (input.captureVideos !== undefined && typeof input.captureVideos !== 'boolean') throw new Error();
    if (input.showReactions !== undefined && typeof input.showReactions !== 'boolean') throw new Error();
    if (input.applyToAll !== undefined && typeof input.applyToAll !== 'boolean') throw new Error();

    applyToAll = input.applyToAll === true;
    if (!applyToAll) {
      if (input.categoryIds !== undefined) {
        if (!Array.isArray(input.categoryIds) || input.categoryIds.length === 0 || input.categoryIds.length > 200) throw new Error();
        const uniqueIds = [...new Set(input.categoryIds.map(id => {
          if (typeof id !== 'string' || !id.trim() || id.length > 100) throw new Error();
          return id.trim();
        }))];
        targetIds = uniqueIds;
      } else if (typeof input.categoryId === 'string' && input.categoryId.trim() && input.categoryId.length <= 100) {
        targetIds = [input.categoryId.trim()];
      } else {
        throw new Error();
      }
    }
  } catch {
    return NextResponse.json({ error: 'Некорректные настройки медиа' }, { status: 400, headers });
  }

  try {
    const data = {
      capturePhotos: input.capturePhotos as boolean,
      ...(input.captureVideos === undefined ? {} : { captureVideos: input.captureVideos as boolean }),
      ...(input.showReactions === undefined ? {} : { showReactions: input.showReactions as boolean }),
    };

    const activeTheme = applyToAll ? await readActiveApplicationTheme(prisma) : null;
    const allWhere = activeTheme ? { theme: activeTheme } : { theme: null, slug: { not: 'global_pro' } };
    const result = await prisma.category.updateMany({
      where: applyToAll ? allWhere : (targetIds!.length === 1 ? { id: targetIds![0] } : { id: { in: targetIds! } }),
      data,
    });

    if (!result.count) {
      return NextResponse.json({ error: applyToAll ? 'Категории не найдены' : 'Категория не найдена' }, { status: 404, headers });
    }
    return NextResponse.json({
      updatedCount: result.count,
      capturePhotos: input.capturePhotos,
      captureVideos: input.captureVideos,
      showReactions: input.showReactions,
    }, { headers });
  } catch {
    return NextResponse.json({ error: 'Не удалось сохранить настройку медиа' }, { status: 503, headers });
  }
}
