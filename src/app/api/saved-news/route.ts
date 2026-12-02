import { NextResponse } from 'next/server';
import { AuthenticationError, requireCurrentUser } from '@/lib/auth/current-user';
import { readBoundedJson } from '@/lib/bounded-json';
import { presentLeadEngagement } from '@/lib/lead-engagement';
import { buildLeadTitle } from '@/lib/lead-title';
import { prisma } from '@/lib/prisma';
import { themeHasPublications } from '@/lib/publication-policy';
import { removeNewsContacts } from '@/lib/redact-contact';
import { isSameAppOrigin } from '@/lib/same-app-origin';
import { publicationExpiryReason, publicationIdPattern } from '@/lib/saved-publications';

const pageSize = 30;

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

function handleError(error: unknown) {
  if (error instanceof AuthenticationError) return reply({ error: error.message }, 401);
  console.error('[СОХРАНЁННЫЕ ПУБЛИКАЦИИ]', error);
  return reply({ error: 'Не удалось обработать сохранённые публикации' }, 500);
}

export async function GET(request: Request) {
  try {
    const { id: userId } = await requireCurrentUser();
    const { searchParams } = new URL(request.url);
    const publicationTheme = searchParams.get('theme') ?? 'news';
    if (!themeHasPublications(publicationTheme)) return reply({ error: 'Некорректная тема публикаций' }, 400);
    const cursor = searchParams.get('before');
    const [cursorDate, cursorId] = cursor?.split('_') ?? [];
    const before = cursorDate ? new Date(cursorDate) : null;
    if (cursor !== null && (!before || !Number.isFinite(before.getTime()) || !publicationIdPattern.test(cursorId ?? '') || cursor !== `${before.toISOString()}_${cursorId}`)) {
      return reply({ error: 'Некорректная страница сохранённых публикаций' }, 400);
    }

    const rows = await prisma.savedNews.findMany({
      where: {
        userId, publicationTheme,
        ...(before && { OR: [{ savedAt: { lt: before } }, { savedAt: before, leadId: { lt: cursorId } }] }),
      },
      orderBy: [{ savedAt: 'desc' }, { leadId: 'desc' }],
      take: pageSize + 1,
    });
    const page = rows.slice(0, pageSize);
    const leadIds = page.map(row => row.leadId);
    if (!leadIds.length) return reply({ items: [], next: null });

    const [originals, removals] = await Promise.all([
      prisma.lead.findMany({
        where: { id: { in: leadIds } },
        select: {
          id: true, accessMode: true, publicationTheme: true, deletedAt: true, expiresAt: true,
          media: { where: { ready: true }, select: { id: true, mimeType: true }, orderBy: { position: 'asc' }, take: 7 },
        },
      }),
      prisma.leadDeletion.findMany({
        where: { id: { in: leadIds }, reason: { not: publicationExpiryReason } },
        select: { id: true },
      }),
    ]);
    const originalById = new Map(originals.map(lead => [lead.id, lead]));
    const removed = new Set(removals.map(row => row.id));
    const now = new Date();
    const items = page.flatMap(row => {
      const original = originalById.get(row.leadId);
      if (removed.has(row.leadId) || (original && (original.deletedAt || original.accessMode !== 'PUBLIC' || original.publicationTheme !== publicationTheme))) return [];
      return [{
        id: row.leadId, title: row.title, rawText: row.rawText, city: row.city, publishedAt: row.publishedAt,
        category: { name: row.categoryName }, accessMode: 'PUBLIC', publicationTheme,
        ...(publicationTheme === 'news' ? { isNewsSaved: true } : { isPublicationSaved: true }),
        media: original && (!original.expiresAt || original.expiresAt > now) ? original.media : [],
      }];
    });
    const last = page.at(-1);
    return reply({ items, next: rows.length > pageSize && last ? `${last.savedAt.toISOString()}_${last.leadId}` : null });
  } catch (error) {
    return handleError(error);
  }
}

export async function PUT(request: Request) {
  if (!isSameAppOrigin(request)) return reply({ error: 'Недопустимый источник запроса' }, 403);
  try {
    const { id: userId } = await requireCurrentUser();
    const publicationTheme = new URL(request.url).searchParams.get('theme') ?? 'news';
    if (!themeHasPublications(publicationTheme)) return reply({ error: 'Некорректная тема публикаций' }, 400);
    const body = await readBoundedJson(request, 512).catch(() => null) as { leadId?: unknown; saved?: unknown } | null;
    if (typeof body?.leadId !== 'string' || !publicationIdPattern.test(body.leadId) || typeof body.saved !== 'boolean') {
      return reply({ error: 'Некорректные данные закладки' }, 400);
    }
    const leadId = body.leadId.toLowerCase();
    if (!body.saved) {
      await prisma.savedNews.deleteMany({ where: { userId, leadId, publicationTheme } });
      return reply({ saved: false });
    }

    const lead = await prisma.lead.findFirst({
      where: {
        id: leadId, accessMode: 'PUBLIC', publicationTheme, status: 'NEW', deletedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      },
      select: {
        title: true, rawText: true, sourceEngagement: true, city: true, publishedAt: true,
        category: { select: { name: true } },
      },
    });
    if (!lead) return reply({ error: publicationTheme === 'news' ? 'Новость больше недоступна в ленте' : 'Публикация больше недоступна в ленте' }, 404);
    const presentedText = presentLeadEngagement(lead.rawText, lead.sourceEngagement).text;
    const text = publicationTheme === 'news' ? removeNewsContacts(presentedText) : presentedText;
    const title = publicationTheme === 'news' ? (text ? buildLeadTitle(text) : 'Новость') : lead.title;
    await prisma.savedNews.createMany({
      data: {
        userId, leadId, publicationTheme, rawText: text, title,
        city: lead.city, categoryName: lead.category.name, publishedAt: lead.publishedAt,
      },
      skipDuplicates: true,
    });
    return reply({ saved: true });
  } catch (error) {
    return handleError(error);
  }
}
