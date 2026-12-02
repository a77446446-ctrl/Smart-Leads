import { NextResponse } from 'next/server';
import type { Prisma } from '@prisma/client';
import { AuthenticationError, requireCurrentUser } from '@/lib/auth/current-user';
import { prisma } from '@/lib/prisma';
import { hasActionableLeadContact, redactContactInfo, removeNewsContacts } from '@/lib/redact-contact';
import { buildLeadTitle } from '@/lib/lead-title';
import { uniqueLeadCards, cleanLeadText } from '@/lib/lead-content';
import { presentLeadEngagement } from '@/lib/lead-engagement';
import { APPLICATION_THEME_SETTING_KEY, isApplicationThemeId } from '@/lib/application-theme';
import { themeHasPublications } from '@/lib/publication-policy';

export const dynamic = 'force-dynamic';

async function withRetry<T>(operation: () => Promise<T>, attempts = 3): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
      const transient = ['connection terminated', 'connection timeout', 'econnrefused'].some((value) => message.includes(value));
      if (!transient || attempt === attempts - 1) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
    }
  }
  throw lastError;
}

export async function GET(request: Request) {
  try {
    const user = await requireCurrentUser();
    const { searchParams } = new URL(request.url);
    const categoryId = searchParams.get('categoryId');
    const leadId = searchParams.get('leadId');
    const owned = searchParams.get('owned') === 'true';
    const requestedStatus = searchParams.get('status');
    const takeParam = Number(searchParams.get('take') || '100');
    const take = Number.isInteger(takeParam) ? Math.min(Math.max(takeParam, 1), 200) : 100;

    const where: Prisma.LeadWhereInput = { deletedAt: null };
    if (leadId) {
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(leadId)) {
        return NextResponse.json({ error: 'Некорректный идентификатор лида' }, { status: 400 });
      }
      where.id = leadId;
    }
    if (categoryId && categoryId !== 'all' && categoryId.length <= 100) where.categoryId = categoryId;

    if (owned) {
      where.purchases = { some: { userId: user.id } };
      where.status = requestedStatus === 'ARCHIVED' ? 'ARCHIVED' : { not: 'ARCHIVED' };
    } else {
      where.status = 'NEW';
      where.OR = [{ expiresAt: null }, { expiresAt: { gt: new Date() } }];
      // После пересчёта ключей копии не занимают лимит выдачи. Прямые ссылки остаются рабочими.
      if (!leadId) where.duplicateOfId = null;
    }

    const themeSetting = !owned && !leadId ? await withRetry(() => prisma.setting.findUnique({
      where: { key: APPLICATION_THEME_SETTING_KEY }, select: { value: true },
    })) : null;
    const theme = isApplicationThemeId(themeSetting?.value) ? themeSetting.value : null;
    if (theme) {
      if (themeHasPublications(theme)) {
        where.accessMode = 'PUBLIC';
        where.publicationTheme = theme;
      } else {
        where.accessMode = 'CONTACT';
        where.AND = [{ OR: [{ publicationTheme: theme }, { publicationTheme: null, category: { is: { theme } } }] }];
      }
    }

    const databaseTake = owned ? take : Math.min(take * 3, 600);
    const leads = await withRetry(() => prisma.lead.findMany({
      where,
      take: databaseTake,
      orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        title: true,
        rawText: true,
        sourceEngagement: true,
        phone: true,
        allowContactless: true,
        accessMode: true,
        publicationTheme: true,
        media: { where: { ready: true }, select: { id: true, mimeType: true }, orderBy: { position: 'asc' }, take: 7 },
        city: true,
        categoryId: true,
        sourceChat: true,
        score: true,
        price: true,
        status: true,
        createdAt: true,
        publishedAt: true,
        expiresAt: true,
        category: {
          select: { id: true, name: true, slug: true, paymentMode: true, imageUrl: true, showReactions: true },
        },
      },
    }));

    const publicationText = (lead: typeof leads[number], text: string) =>
      lead.publicationTheme === 'news' ? removeNewsContacts(text) : text;
    const visibleLeads = owned
      ? leads
      : uniqueLeadCards(leads
        .filter((lead) => lead.accessMode === 'PUBLIC' || lead.allowContactless
          || lead.category.slug === 'info'
          || hasActionableLeadContact([lead.title, lead.rawText, lead.phone || ''].join('\n'))),
        (lead) => publicationText(lead, presentLeadEngagement(lead.rawText, lead.sourceEngagement).text),
      ).sort((left, right) => Number(right.publishedAt ?? right.createdAt ?? 0) - Number(left.publishedAt ?? left.createdAt ?? 0))
        .slice(0, take);

    const publicIds = owned ? [] : visibleLeads.filter(lead => lead.accessMode === 'PUBLIC' && themeHasPublications(lead.publicationTheme)).map(lead => lead.id);
    const bookmarks = publicIds.length ? await withRetry(() => prisma.savedNews.findMany({
      where: { userId: user.id, leadId: { in: publicIds } }, select: { leadId: true, publicationTheme: true },
    })) : [];
    const savedPublications = new Set(bookmarks.map(row => `${row.publicationTheme}:${row.leadId}`));

    return NextResponse.json(visibleLeads.map((lead) => {
      const { expiresAt, ...record } = lead;
      const isPublic = lead.accessMode === 'PUBLIC';
      const presentation = presentLeadEngagement(lead.rawText, lead.sourceEngagement);
      const isNews = isPublic && lead.publicationTheme === 'news';
      const isSaved = savedPublications.has(`${lead.publicationTheme}:${lead.id}`);
      const cleanedText = isPublic ? publicationText(lead, presentation.text) : cleanLeadText(presentation.text);
      const title = isNews ? (cleanedText ? buildLeadTitle(cleanedText) : 'Новость') : isPublic ? lead.title : buildLeadTitle(lead.rawText, lead.title);
      // Тело статистики тоже может содержать контакты: в ответ отдаём только счётчики.
      const sourceEngagement = presentation.engagement?.show
        ? { ...presentation.engagement, body: '', reactions: lead.category.showReactions === false ? [] : presentation.engagement.reactions } : null;
      return owned ? {
        ...record,
        sourceEngagement,
        title,
        rawText: cleanedText,
        ...(isNews ? { phone: null, sourceChat: null } : {}),
        isPurchased: true,
      } : {
        ...record,
        sourceEngagement,
        title: isPublic ? title : redactContactInfo(title, true),
        rawText: isPublic ? cleanedText : redactContactInfo(cleanedText, true),
        phone: isPublic && !isNews ? lead.phone : null,
        sourceChat: null,
        isPurchased: false,
        media: isPublic ? lead.media : [],
        ...(isNews ? { isNewsSaved: isSaved, expiresAt }
          : isPublic && themeHasPublications(lead.publicationTheme) ? { isPublicationSaved: isSaved } : {}),
      };
    }), { headers: { 'Cache-Control': 'private, no-store', ...(theme ? { 'X-Application-Theme': theme } : {}) } });
  } catch (error) {
    if (error instanceof AuthenticationError) {
      return NextResponse.json({ error: error.message }, { status: 401 });
    }
    console.error('[LEADS]', error);
    return NextResponse.json({ error: 'Не удалось загрузить лиды' }, { status: 500 });
  }
}
