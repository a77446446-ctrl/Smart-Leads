// 23.09.2026: владелец разрешил только подключение отдельного тематического обработчика.
// 23.09.2026: дополнительно разрешено извлечение фотографий без изменения входа, сессий и прокси.
// Удаляем только согласованные правки для сравнения всего остального файла с исходным SHA-256.
// Эталон взят из de09017:src/services/max-parser.ts, переносы строк приведены к LF.
import { originalBeforeRecovery } from './parser-recovery-extension.mjs';
export const ORIGINAL_PARSER_NORMALIZED_SHA256 = '02d18d99caaac3e18ac1a377af0f388068c6fd2486b5b7a60910acd29dd7b4af';
export function originalParserSource(source) {
  source = source.replace(/\r\n/g, '\n');
  const nov30Changes = [
    // 30.11.2026: разрешена изоляция категорий по активной теме приложения, метки запуска и обновление времени окончания.
    ["import { buildOtherCategorySlug, otherCategoryName, readActiveApplicationTheme } from '@/lib/application-theme';\n", ''],
    [[
      'async function resolveCategory(categoryValue: unknown) {',
      "  const value = String(categoryValue || 'other').trim().slice(0, 100);",
      '  const activeTheme = await readActiveApplicationTheme(prisma);',
      '  const themeScope = activeTheme ? { theme: activeTheme } : {};',
      '  const existing = await withDbRetry(() => prisma.category.findFirst({',
      '    where: { ...themeScope, OR: [{ slug: value }, { slug: value.toLowerCase() }, { name: value }] },',
      '  }));',
      '  if (existing) return existing;',
      '  const otherSlug = buildOtherCategorySlug(activeTheme);',
      '  const fallback = await withDbRetry(() => prisma.category.findFirst({',
      "    where: { ...themeScope, OR: [{ slug: 'other' }, { slug: otherSlug }, { name: { in: ['Другое', 'Прочее', 'Other'] } }] },",
      '  }));',
      '  if (fallback) return fallback;',
      '  return withDbRetry(() => prisma.category.upsert({',
      '    where: { slug: otherSlug },',
      '    update: activeTheme ? { theme: activeTheme } : {},',
      "    create: { name: otherCategoryName(activeTheme), slug: otherSlug, theme: activeTheme, leadPrice: 50 },",
      '  }));',
      '}',
    ].join('\n'), [
      'async function resolveCategory(categoryValue: unknown) {',
      "  const value = String(categoryValue || 'other').trim().slice(0, 100);",
      '  const existing = await withDbRetry(() => prisma.category.findFirst({',
      '    where: { OR: [{ slug: value }, { slug: value.toLowerCase() }, { name: value }] },',
      '  }));',
      '  if (existing) return existing;',
      '  const fallback = await withDbRetry(() => prisma.category.findFirst({',
      "    where: { OR: [{ slug: 'other' }, { name: { in: ['Другое', 'Прочее', 'Other'] } }] },",
      '  }));',
      '  if (fallback) return fallback;',
      '  return withDbRetry(() => prisma.category.upsert({',
      "    where: { slug: 'other' },",
      '    update: {},',
      "    create: { name: 'Другое', slug: 'other', leadPrice: 50 },",
      '  }));',
      '}',
    ].join('\n')],
    [[
      "async function syncWithoutLease(leaseToken: string, trigger?: 'auto' | 'manual'): Promise<SyncResult> {",
      '  const logs: LogEntry[] = [];',
      "  if (trigger === 'auto') pushLog(logs, 'Начинается автопарсинг');",
      "  else if (trigger === 'manual') pushLog(logs, 'Запущен ручной парсинг');",
      '  if (logs.length > 0) await saveParserProgress(logs);',
    ].join('\n'), [
      'async function syncWithoutLease(leaseToken: string): Promise<SyncResult> {',
      '  const logs: LogEntry[] = [];',
    ].join('\n')],
    [
      '      pushLog(logs, `Парсинг чата [${item.chat.name}] закончен: сообщений ${worker.messages.length}, новых лидов: ${chatLeads}${workerDetail}`);',
      '      pushLog(logs, `[${item.chat.name}] сообщений: ${worker.messages.length}, новых лидов: ${chatLeads}${workerDetail}`);',
    ],
    [
      '    pushLog(logs, `Парсинг закончен. Новых лидов: ${leadsCount}; ошибок чатов: ${failedChats}`);',
      '    pushLog(logs, `Готово. Лидов: ${leadsCount}; ошибок чатов: ${failedChats}`);',
    ],
    [
      "  sync: async (reservedLease?: string, options?: { trigger?: 'auto' | 'manual' }): Promise<SyncResult> => {",
      '  sync: async (reservedLease?: string): Promise<SyncResult> => {',
    ],
    [
      '      const result = await syncWithoutLease(leaseToken, options?.trigger);',
      '      const result = await syncWithoutLease(leaseToken);',
    ],
    [[
      '    } finally {',
      '      clearInterval(heartbeat);',
      '      const finishedAt = Date.now().toString();',
      '      await prisma.setting.upsert({',
      "        where: { key: 'maks_parser_last_run' },",
      '        update: { value: finishedAt },',
      "        create: { key: 'maks_parser_last_run', value: finishedAt },",
      '      }).catch(() => {});',
      '      await releaseParserLease(leaseToken, leaseResult);',
      '    }',
    ].join('\n'), [
      '    } finally {',
      '      clearInterval(heartbeat);',
      '      await releaseParserLease(leaseToken, leaseResult);',
      '    }',
    ].join('\n')],
  ];
  for (const [after, before] of nov30Changes) {
    if (source.split(after).length !== 2) throw new Error('Не совпадает согласованная точка изменения парсера: ' + after);
    source = source.replace(after, before);
  }

  source = originalBeforeRecovery('parser', source);
  const changes = [
    // 26.09.2026: сохранение настроек во время парсинга не должно откатываться его результатом.
    ["import { saveParserChatResults } from './parser-chat-results';", ''],
    ['  await saveParserChatResults(legacyChats);', [
      '  await prisma.setting.upsert({',
      "    where: { key: 'maks_parsing_chats' },",
      '    update: { value: JSON.stringify(legacyChats) },',
      "    create: { key: 'maks_parsing_chats', value: JSON.stringify(legacyChats) },",
      '  });',
    ].join('\n')],
    ['          .filter((item): item is WorkerResult[\'messages\'][number] => Boolean(item && typeof item.text === \'string\'))',
      '          .filter((item): item is { text: string; id?: string } => Boolean(item && typeof item.text === \'string\'))'],
    ['  messages: Array<{ text: string; id?: string; photos?: StagedPhoto[]; photoError?: string; photoReport?: PhotoReport; engagement?: unknown }>;',
      '  messages: Array<{ text: string; id?: string }>;'],
    ['          expiresAt: null,', ''],
    ["import { photoCaptureEnvironment } from './lead-media';", ''],
    ["import type { StagedPhoto, PhotoReport } from '@/lib/lead-media';", ''],
    ['  const photoEnvironment = await photoCaptureEnvironment();', ''],
    ['        ...photoEnvironment,', ''],
    ["import { selectMessageProcessor } from './themed-message-processor';", ''],
    ['      const processReceivedMessage = await selectMessageProcessor(processMessage);', ''],
    ['        if (await processReceivedMessage(message, chatUrl, title, item.chat.parseAll, logs)) {', '        if (await processMessage(message, chatUrl, title, item.chat.parseAll, logs)) {'],
  ];
  for (const [after, before] of changes) {
    if (source.split(after).length !== 2) throw new Error('Не совпадает согласованная точка подключения тематического обработчика');
    const suffix = before === '' ? (source.slice(source.indexOf(after) + after.length).startsWith('\n') ? '\n' : '') : '';
    source = source.replace(after + suffix, before);
  }
  return source.replace(/\r\n/g, '\n');
}

// Эталон Python-worker до дополнения фотографиями, переносы приведены к LF.
export const ORIGINAL_WORKER_NORMALIZED_SHA256 = '0498e26e289da8005d6972bfdea41a653a4aa56c50c297a5233b386e2fff57e5';
export function originalWorkerSource(source) {
  source = originalBeforeRecovery('worker', source);
  // 27.09.2026: последовательное чтение конца истории, без изменения входа и прокси.
  source = source.replace('from parser_history import latest_messages\n', '');
  source = source.replace('            title = extract_title(page)\n            messages = latest_messages(page, extract_messages)',
    '            human_scroll(page)\n            title = extract_title(page)\n            messages = extract_messages(page)');
  // 26.09.2026: пользователь запросил отдельное отображение реакций и счётчиков MAX.
  for (const line of ['from parser_engagement import enrich_engagement', '            enrich_engagement(page, messages)']) {
    if (source.split(line + '\n').length !== 2) throw new Error('Не совпадает точка сбора статистики MAX');
    source = source.replace(line + '\n', '');
  }
  for (const line of ['from parser_media import MessagePhotos', '            photos = MessagePhotos(page)', '            photos.enrich(messages)']) {
    if (source.split(line + '\n').length !== 2) throw new Error('Не совпадает согласованное дополнение фотографий');
    source = source.replace(line + '\n', '');
  }
  return source;
}
