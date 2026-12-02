import { NextResponse } from 'next/server';
import { AuthenticationError, requireCurrentUser } from '@/lib/auth/current-user';
import { readBoundedJson } from '@/lib/bounded-json';
import { prisma } from '@/lib/prisma';
import { themeHasPublications } from '@/lib/publication-policy';
import { countVisibleSavedPublications, publicationIdPattern } from '@/lib/saved-publications';
import { isSameAppOrigin } from '@/lib/same-app-origin';

export async function POST(request: Request) {
  if (!isSameAppOrigin(request)) return NextResponse.json({ error: 'Недопустимый источник запроса' }, { status: 403 });
  try {
    const { id: userId } = await requireCurrentUser();
    const body = await readBoundedJson(request, 512).catch(() => null) as { leadId?: unknown; theme?: unknown } | null;
    if (typeof body?.leadId !== 'string' || !publicationIdPattern.test(body.leadId) || !themeHasPublications(body.theme)) {
      return NextResponse.json({ error: 'Некорректные данные публикации' }, { status: 400 });
    }
    const leadId = body.leadId.toLowerCase();
    const publicationTheme = body.theme;
    const lead = await prisma.lead.findFirst({
      where: {
        id: leadId, accessMode: 'PUBLIC', publicationTheme, status: 'NEW', deletedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: { id: true },
    });
    if (!lead && !await countVisibleSavedPublications(userId, publicationTheme, leadId)) {
      return NextResponse.json({ error: 'Публикация недоступна' }, { status: 404 });
    }

    const key = { userId, leadId, publicationTheme };
    const lastOpenedAt = new Date();
    await prisma.publicationOpen.upsert({
      where: { userId_leadId_publicationTheme: key },
      create: { ...key, lastOpenedAt },
      update: { lastOpenedAt },
    });
    return new Response(null, { status: 204 });
  } catch (error) {
    if (error instanceof AuthenticationError) return NextResponse.json({ error: error.message }, { status: 401 });
    console.error('[ОТКРЫТИЕ ПУБЛИКАЦИИ]', error);
    return NextResponse.json({ error: 'Не удалось учесть открытие публикации' }, { status: 500 });
  }
}
