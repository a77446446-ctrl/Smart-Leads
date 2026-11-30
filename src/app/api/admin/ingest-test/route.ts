import { NextResponse } from 'next/server';
import { adminGuard } from '@/lib/auth/admin-guard';
import { APPLICATION_THEME_SETTING_KEY, isApplicationThemeId } from '@/lib/application-theme';
import { readBoundedJson } from '@/lib/bounded-json';
import { cleanLeadText } from '@/lib/lead-content';
import { buildLeadContentFingerprint, DuplicateLeadError, isUniqueConstraintError } from '@/lib/lead-identity';
import { publicationExpiresAt } from '@/lib/lead-media';
import { buildLeadTitle } from '@/lib/lead-title';
import { prisma } from '@/lib/prisma';
import { themeHasPublications } from '@/lib/publication-policy';
import { isSameAppOrigin } from '@/lib/same-app-origin';
import { aiService } from '@/services/ai';
import { createLeadWithDeliveries, LeadContactRequiredError } from '@/services/bot-outbox';

export const dynamic = 'force-dynamic';
const headers = { 'Cache-Control': 'no-store' };

export async function POST(request: Request) {
  const denied = await adminGuard();
  if (denied) return denied;

  if (!isSameAppOrigin(request)) {
    return NextResponse.json({ error: 'Запрос с другого сайта запрещён' }, { status: 403, headers });
  }
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
    return NextResponse.json({ error: 'Ожидался JSON' }, { status: 415, headers });
  }

  let rawText = '';
  try {
    const body = await readBoundedJson(request, 64 * 1024) as { rawText?: unknown } | null;
    if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.rawText !== 'string') {
      throw new Error('INVALID_BODY');
    }
    rawText = body.rawText.replace(/\u0000/g, '').trim();
    if (!rawText || rawText.length > 20_000) {
      return NextResponse.json({ error: 'Текст должен содержать от 1 до 20000 символов' }, { status: 400, headers });
    }
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof RangeError ? 'Запрос слишком большой' : 'Некорректное тело запроса' },
      { status: error instanceof RangeError ? 413 : 400, headers },
    );
  }

  try {
    const [themeSetting, processed] = await Promise.all([
      prisma.setting.findUnique({ where: { key: APPLICATION_THEME_SETTING_KEY }, select: { value: true } }),
      aiService.processLead(rawText),
    ]);
    const theme = isApplicationThemeId(themeSetting?.value) ? themeSetting.value : null;
    const publicAccess = theme ? themeHasPublications(theme) : false;

    if (processed.isSpam) {
      return NextResponse.json({
        status: 'ignored',
        reason: 'spam',
        message: 'Отклонено: определено как спам',
      }, { headers });
    }

    const category = typeof prisma.category.findFirst === 'function'
      ? await prisma.category.findFirst({
          where: { slug: processed.category, ...(theme ? { theme } : {}) },
          select: { id: true, name: true, leadPrice: true, ttlMinutes: true },
        })
      : await prisma.category.findUnique({
          where: { slug: processed.category },
          select: { id: true, name: true, leadPrice: true, ttlMinutes: true },
        });
    if (!category) {
      return NextResponse.json({
        status: 'ignored',
        reason: 'category_not_found',
        message: 'Отклонено: подходящая категория не найдена в базе',
      }, { headers });
    }

    let leadId: string;
    let leadTitle: string;

    if (publicAccess) {
      const cleaned = cleanLeadText(rawText);
      const contentFingerprint = buildLeadContentFingerprint({ rawText });
      const duplicate = await prisma.lead.findUnique({
        where: { contentFingerprint },
        select: { id: true },
      });
      if (duplicate) {
        return NextResponse.json({
          status: 'ignored',
          reason: 'duplicate',
          leadId: duplicate.id,
          message: 'Отклонено: такая публикация уже есть в базе',
        }, { headers });
      }
      const created = await prisma.lead.create({
        data: {
          title: buildLeadTitle(cleaned, processed.title),
          rawText,
          city: processed.city,
          categoryId: category.id,
          sourceChat: 'Тест в админке',
          contentFingerprint,
          allowContactless: true,
          accessMode: 'PUBLIC',
          publicationTheme: theme,
          expiresAt: publicationExpiresAt(category.ttlMinutes),
          score: processed.score,
          price: 0,
          status: 'NEW',
        },
        select: { id: true, title: true },
      });
      leadId = created.id;
      leadTitle = created.title;
    } else {
      const created = await createLeadWithDeliveries({
        title: processed.title,
        rawText,
        city: processed.city,
        categoryId: category.id,
        sourceChat: 'Тест в админке',
        ...(theme ? { publicationTheme: theme } : {}),
        score: processed.score,
        price: category.leadPrice,
        status: 'NEW',
      });
      leadId = created.id;
      leadTitle = created.title;
    }

    return NextResponse.json({
      status: 'success',
      leadId,
      title: leadTitle,
      category: category.name,
      city: processed.city,
      analyzedByAi: Boolean(processed.analyzedByAi),
      message: `Добавлено в «${category.name}» (${processed.city})`,
    }, { headers });
  } catch (error) {
    if (error instanceof DuplicateLeadError || isUniqueConstraintError(error)) {
      return NextResponse.json({
        status: 'ignored',
        reason: 'duplicate',
        ...(error instanceof DuplicateLeadError ? { leadId: error.leadId } : {}),
        message: 'Отклонено: такой лид уже есть в базе',
      }, { headers });
    }
    if (error instanceof LeadContactRequiredError) {
      return NextResponse.json({
        status: 'ignored',
        reason: 'contact_not_found',
        message: 'Отклонено: не найден телефон или контакт для связи',
      }, { headers });
    }
    console.error('[ADMIN INGEST TEST]', error);
    return NextResponse.json({ error: 'Не удалось обработать тестовое сообщение' }, { status: 500, headers });
  }
}
