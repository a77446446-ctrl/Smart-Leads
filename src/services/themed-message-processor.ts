import type { Prisma } from '@prisma/client';
import { normalizeEngagement } from '@/lib/lead-engagement';
import { areEquivalentPublications, canonicalPublicationText, cleanLeadText } from '@/lib/lead-content';
import { publicationExpiresAt, type PhotoMessage } from '@/lib/lead-media';
import { attachLeadPhotos, attachLeadVideos, discardStagedPhotos } from './lead-media';
import { prisma } from '@/lib/prisma';
import { APPLICATION_THEME_SETTING_KEY, buildOtherCategorySlug, isApplicationThemeId, otherCategoryName } from '@/lib/application-theme';
import { classifyLeadCategory } from '@/lib/lead-category';
import { buildParserMessageFingerprint, isTechnicalParserMessage } from '@/lib/parser-message-policy';
import { buildLeadContentFingerprint, DuplicateLeadError, isUniqueConstraintError } from '@/lib/lead-identity';
import { hasActionableLeadContact, removeNewsContacts } from '@/lib/redact-contact';
import { buildLeadTitle } from '@/lib/lead-title';
import { hasOnlyExpiredLeadDates } from '@/lib/lead-date';
import { removeSourceChatLinks } from '@/lib/lead-source-link';
import { themeHasPublications } from '@/lib/publication-policy';
import { safeParserError } from '@/lib/parser-accounts';
import { aiService, type LeadAnalyzer } from './ai';
import { createLeadWithDeliveries } from './bot-outbox';

type LogEntry = { time: string; msg: string; type: 'info' | 'success' | 'error' };
type MessageProcessor = (message: PhotoMessage, chatUrl: string, chatTitle: string, parseAll: boolean, logs: LogEntry[]) => Promise<boolean>;

function log(logs: LogEntry[], msg: string, type: LogEntry['type'] = 'info') {
  if (logs.length < 500) logs.push({ time: new Date().toLocaleTimeString('ru-RU', { timeZone: 'Europe/Moscow' }), msg: msg.slice(0, 500), type });
}

function moscowDayKey(date: Date): string {
  return date.toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' });
}

/** Выбор делается после получения сообщений; конфигурация стабильна в пределах пакета чата. */
export async function selectMessageProcessor(legacy: MessageProcessor, analyzer?: LeadAnalyzer): Promise<MessageProcessor> {
  const setting = await prisma.setting.findUnique({ where: { key: APPLICATION_THEME_SETTING_KEY } });
  if (!setting) return legacy;
  if (!isApplicationThemeId(setting.value)) throw new Error('Неизвестная тема приложения. Проверьте раздел «Категории».');
  const theme = setting.value;
  const publicAccess = themeHasPublications(theme);
  const categories = await prisma.category.findMany({ where: { active: true, theme }, orderBy: { slug: 'asc' } });

  const rules = categories.filter(item => item.slug !== 'other' && item.slug !== buildOtherCategorySlug(theme) && !['Другое', 'Прочее', 'Other'].includes(item.name));
  return async (message, chatUrl, _chatTitle, parseAll, logs) => {
    try {
      if (message.photoReport) {
        const report = message.photoReport;
        log(logs, `[${_chatTitle}] Фото MAX: сбор ${report.enabled ? 'включён' : 'выключен'}; сообщений: ${report.messages}; найдено фото: ${report.found}; временных файлов: ${report.saved}; ошибок фото: ${report.errors}`, report.errors ? 'error' : 'info');
      }
      if (message.videoReport) {
        const report = message.videoReport;
        log(logs, `[${_chatTitle}] Видео MAX: найдено ${report.found}; сохранено ${report.saved}; ошибок ${report.errors}`, report.errors ? 'error' : 'info');
      }
      const original = message.text.replace(/\u0000/g, '').trim();
      const engagement = normalizeEngagement(message.engagement, true);
      const parsedPublishedAt = engagement?.publishedAt ? new Date(engagement.publishedAt) : undefined;
      const publishedAt = parsedPublishedAt && Number.isFinite(parsedPublishedAt.getTime()) ? parsedPublishedAt : undefined;
      const body = engagement?.body || cleanLeadText(original);
      const newsText = theme === 'news' ? removeNewsContacts(body, _chatTitle) : null;
      const displayedEngagement = engagement && newsText ? { ...engagement, body: newsText } : engagement;
      if (isTechnicalParserMessage(original)) return false;

      // В пределах одного канала сохраняем ключ сообщения; дедупликация между каналами не зависит от chatUrl.
      const sourcePublication = parseAll && publishedAt;
      const sourceIdentity = sourcePublication ? publishedAt.toISOString() + '\n' + body : original;
      const previousFingerprint = buildParserMessageFingerprint(chatUrl, message.id, sourceIdentity);
      const fingerprint = publicAccess ? buildParserMessageFingerprint(chatUrl + '\nпубликация:' + theme, message.id, sourceIdentity) : previousFingerprint;
      const spamFingerprint = buildParserMessageFingerprint(chatUrl + '\nспам:' + theme, message.id, original);
      const legacyContentFingerprint = buildLeadContentFingerprint({ rawText: original });
      const normalizedBody = newsText !== null ? newsText : cleanLeadText(original);
      const publicationCanonical = canonicalPublicationText(normalizedBody || original);
      const crossChannelIdentity = publicAccess
        ? `${publishedAt ? moscowDayKey(publishedAt) + '\n' : ''}${publicationCanonical || cleanLeadText(original)}`
        : sourcePublication
          ? `${moscowDayKey(publishedAt)}\n${cleanLeadText(body)}`
          : '';
      const contentFingerprint = (publicAccess || sourcePublication) && crossChannelIdentity
        ? buildLeadContentFingerprint({ rawText: crossChannelIdentity })
        : legacyContentFingerprint;

      if (publicAccess && (await prisma.parserSeenMessage.findUnique({ where: { fingerprint } })
        || await prisma.parserSeenMessage.findUnique({ where: { fingerprint: previousFingerprint } }))) return false;

      let existing = await prisma.lead.findFirst({
        where: {
          ...(publicAccess ? { accessMode: 'PUBLIC', publicationTheme: theme } : { accessMode: 'CONTACT' }),
          AND: [{ OR: [{ moderationReason: null }, ...(!parseAll ? [{ fingerprint: spamFingerprint }] : [])] }],
          OR: [{ fingerprint }, { contentFingerprint }, ...(publicAccess ? [{ fingerprint: previousFingerprint }] : []),
            ...(!parseAll ? [{ fingerprint: spamFingerprint }] : []),
            ...(sourcePublication ? [{ contentFingerprint: legacyContentFingerprint, sourceChat: chatUrl }] : [{ rawText: original, sourceChat: chatUrl }])],
        },
        select: {
          id: true, rawText: true, sourceChat: true, expiresAt: true, sourceEngagement: true, moderationReason: true,
          category: { select: { capturePhotos: true, captureVideos: true } },
        },
      });

      let matchedByEdit = false;
      if (!existing && publicAccess && publicationCanonical.length >= 60 && typeof prisma.lead.findMany === 'function') {
        const anchor = publishedAt ?? new Date();
        const windowStart = new Date(anchor.getTime() - 18 * 3_600_000);
        const windowEnd = new Date(anchor.getTime() + 18 * 3_600_000);
        const recentCandidates = await prisma.lead.findMany({
          where: {
            accessMode: 'PUBLIC',
            moderationReason: null,
            publicationTheme: theme,
            deletedAt: null,
            OR: [
              { publishedAt: { gte: windowStart, lte: windowEnd } },
              { createdAt: { gte: windowStart, lte: windowEnd } },
            ],
          },
          orderBy: { createdAt: 'desc' },
          take: 80,
          select: {
            id: true, rawText: true, sourceChat: true, expiresAt: true, sourceEngagement: true, moderationReason: true,
            category: { select: { capturePhotos: true, captureVideos: true } },
          },
        });
        existing = recentCandidates.find(candidate =>
          areEquivalentPublications(normalizedBody || original, candidate.rawText),
        ) ?? null;
        matchedByEdit = Boolean(existing);
      }

      if (existing) {
        if (existing.moderationReason) return false;
        if (existing.sourceChat !== chatUrl || (existing.expiresAt && existing.expiresAt.getTime() <= Date.now())) return false;
        const updateData: Prisma.LeadUpdateInput = {};
        if (original.length > existing.rawText.length && (matchedByEdit || areEquivalentPublications(normalizedBody || original, existing.rawText))) {
          updateData.rawText = original;
          updateData.title = newsText !== null ? (newsText ? buildLeadTitle(newsText) : 'Новость') : original.split(/\r?\n/).find(line => line.trim())!.trim().slice(0, 200);
        }
        if (displayedEngagement) {
          const savedEngagement = normalizeEngagement(existing.sourceEngagement, true);
          const sourceEngagement = { ...savedEngagement, ...displayedEngagement };
          // При следующей загрузке MAX отдельная реакция может временно остаться без иконки.
          if (!displayedEngagement.reactions.some(reaction => reaction.emoji || reaction.image) && savedEngagement?.reactions.length) {
            sourceEngagement.reactions = savedEngagement.reactions;
          }
          updateData.sourceEngagement = sourceEngagement;
          if (publishedAt) updateData.publishedAt = publishedAt;
          if (sourcePublication && !matchedByEdit) {
            updateData.fingerprint = fingerprint;
            updateData.contentFingerprint = contentFingerprint;
          }
        }
        if (Object.keys(updateData).length > 0) {
          await prisma.lead.update({ where: { id: existing.id }, data: updateData });
        }
        if (existing.category.capturePhotos) {
          if (message.photoError) log(logs, message.photoError, 'error');
          try { await attachLeadPhotos(existing.id, message); }
          catch { log(logs, 'Не удалось дополнить существующее сообщение фотографиями', 'error'); }
        }
        if (existing.category.captureVideos) {
          if (message.videoError) log(logs, message.videoError, 'error');
          try { await attachLeadVideos(existing.id, message); }
          catch { log(logs, 'Не удалось дополнить существующее сообщение видео', 'error'); }
        }
        return false;
      }

      const match = classifyLeadCategory(body, rules, true);
      let spamReason = parseAll ? null : analyzer?.localSpamReason?.(body) ?? null;
      if (!parseAll && !spamReason && !match.matched && !analyzer?.enabled) {
        log(logs, 'Тематический отбор: нет подходящей активной категории по словам');
        // Отказ по текущим правилам не запоминается навсегда: администратор может исправить слова.
        return false;
      }
      let metadata: Awaited<ReturnType<typeof aiService.processLead>> | null = null;
      if (!spamReason) {
        try { metadata = await (analyzer?.processLead ?? aiService.processLead)(body, parseAll); }
        catch (error) {
          log(logs, 'Анализ метаданных недоступен: ' + safeParserError(error));
        }
        if (!parseAll && metadata?.isSpam) spamReason = metadata.spamReason || 'ИИ распознал спам или рекламу';
      }
      if (!parseAll && !spamReason) {
        if (!metadata || metadata.score < 30) return false;
        if (!publicAccess && (original.length <= 15 || original.length >= 2000
          || !hasActionableLeadContact(removeSourceChatLinks(original, chatUrl)) || hasOnlyExpiredLeadDates(original))) return false;
      }
      const usedModel = metadata?.analyzedByAi === true;
      const needsStrongFallback = (analyzer?.requested || analyzer?.enabled) && !usedModel;
      const localMatch = match.matched && (!needsStrongFallback || match.strongHeadlineMatch);
      const categorySlug = usedModel ? metadata.category : match.categorySlug;
      const categoryMatched = usedModel ? metadata.categoryMatched : localMatch;
      let category = rules.find(item => item.slug === categorySlug && categoryMatched);
      const usedFallback = !category;
      if (!parseAll && !category && !spamReason) return false;
      if (!category) {
        // Режим «Всё» сохраняет несовпавшие сообщения в общую рубрику текущей темы, даже если она выключена для отбора.
        const otherSlug = buildOtherCategorySlug(theme);
        const existingOther = typeof prisma.category.findFirst === 'function'
          ? await prisma.category.findFirst({
              where: { theme, OR: [{ slug: 'other' }, { slug: otherSlug }, { name: { in: ['Другое', 'Прочее', 'Other'] } }] },
            })
          : null;
        category = existingOther ?? await prisma.category.upsert({
          where: { slug: otherSlug },
          update: { theme },
          create: { name: otherCategoryName(theme), slug: otherSlug, theme, leadPrice: publicAccess ? 0 : 50 },
        });
      }
      const data: Prisma.LeadUncheckedCreateInput = {
        title: newsText !== null ? (newsText ? buildLeadTitle(newsText) : 'Новость') : original.split(/\r?\n/).find(line => line.trim())!.trim().slice(0, 200),
        rawText: original, city: String(metadata?.city || 'Не указан').slice(0, 100),
        ...(displayedEngagement ? { sourceEngagement: displayedEngagement } : {}),
        ...(publishedAt ? { publishedAt } : {}),
        categoryId: category.id, sourceChat: chatUrl, fingerprint, contentFingerprint,
        allowContactless: publicAccess || parseAll, publicationTheme: theme,
        accessMode: publicAccess ? 'PUBLIC' : 'CONTACT', price: publicAccess ? 0 : category.leadPrice,
        expiresAt: publicAccess ? publicationExpiresAt(category.ttlMinutes) : null,
        score: publicAccess || parseAll ? 100 : Math.min(100, Math.max(0, metadata?.score || 50)), status: 'NEW',
      };
      if (spamReason) {
        await prisma.lead.create({ data: {
          ...data, status: 'SPAM', score: 0, price: 0, moderationReason: spamReason,
          fingerprint: spamFingerprint, contentFingerprint: null, sourceEngagement: undefined,
        } });
        log(logs, 'В «Спам»: ' + spamReason);
        return false;
      }
      let lead: { id: string };
      if (publicAccess) {
        // Новость не попадает в прежнюю очередь платных анонсов «забрать контакт».
        // Уникальные индексы fingerprint/contentFingerprint закрывают одновременную запись дублей.
        lead = await prisma.lead.create({ data });
      } else {
        lead = await createLeadWithDeliveries(data, original);
      }
      analyzer?.recordSaved?.(!usedModel && !usedFallback, usedFallback);
      if (category.capturePhotos) {
        if (message.photoError) log(logs, message.photoError, 'error');
        try { await attachLeadPhotos(lead.id, message); }
        catch (error) { log(logs, 'Текст сохранён, фотографии пока недоступны: ' + safeParserError(error), 'error'); }
      }
      if (category.captureVideos) {
        if (message.videoError) log(logs, message.videoError, 'error');
        try { await attachLeadVideos(lead.id, message); }
        catch (error) { log(logs, 'Текст сохранён, видео пока недоступно: ' + safeParserError(error), 'error'); }
      }
      return true;
    } catch (error) {
      if (error instanceof DuplicateLeadError || isUniqueConstraintError(error)) return false;
      log(logs, `Тематическое сообщение не сохранено: ${safeParserError(error)}`, 'error');
      return false;
    } finally {
      await discardStagedPhotos(message);
    }
  };
}
