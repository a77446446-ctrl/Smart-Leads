// 28.09.2026: владелец запросил восстановление проходов после тайм-аутов медиа.
// Проверяем прежние контрольные суммы, исключая только перечисленные точки восстановления.
export function originalBeforeRecovery(file, source) {
  source = source.replace(/\r\n/g, '\n');
  const changes = file === 'worker' ? [
    ['                report_stage("обработка реакций")\n                enrich_engagement(page, messages)\n                report_stage("обработка фотографий")\n                photos.enrich(messages)',
      '                report_stage("обработка фотографий")\n                photos.enrich(messages)\n                report_stage("обработка реакций")\n                enrich_engagement(page, messages)'],
    // Режим MAKS Lead Hub возвращает исходное чтение сообщений, сохраняя диагностику.
    ['    use_themed_parser = os.environ.get("PARSER_MODE") == "themed"\n', ''],
    ['            photos = MessagePhotos(page) if use_themed_parser else None', '            photos = MessagePhotos(page)'],
    [
      '            report_stage("чтение последних сообщений")\n            if use_themed_parser:\n                title = extract_title(page)\n                messages = latest_messages(page, extract_messages)\n            else:\n                human_scroll(page)\n                title = extract_title(page)\n                messages = extract_messages(page)',
      '            title = extract_title(page)\n            report_stage("чтение последних сообщений")\n            messages = latest_messages(page, extract_messages)',
    ],
    ['            if photos is not None:\n                report_stage("обработка фотографий")\n                photos.enrich(messages)\n                report_stage("обработка реакций")\n                enrich_engagement(page, messages)',
      '            report_stage("обработка фотографий")\n            photos.enrich(messages)\n            report_stage("обработка реакций")\n            enrich_engagement(page, messages)'],
    ["from parser_progress import begin, checkpoint, stage as report_stage\n", ''],
    ['    begin()\n', ''],
    ['    requested_chat_url = chat_url\n', ''],
    ['            report_stage(stage)\n', '', 3],
    ['            report_stage("чтение последних сообщений")\n', ''],
    ['            checkpoint(result(requested_chat_url, "OK", title=title, messages=messages))\n', ''],
    ['            report_stage("обработка фотографий")\n', ''],
    ['            report_stage("обработка реакций")\n', ''],
    ['        report_stage("закрытие браузера")\n', ''],
    ['    main()\n', '    main()'],
  ] : [
    // Сохранённая тема включает тематический режим до запуска worker.
    ['    const processReceivedMessage = await selectMessageProcessor(referenceProcessor, analyzer);\n    const useThemedParser = processReceivedMessage !== referenceProcessor || process.env.PARSER_MODE === \'themed\';\n', ''],
    ['async function syncWithoutLease(leaseToken: string): Promise<SyncResult> {\n', "async function syncWithoutLease(leaseToken: string): Promise<SyncResult> {\n  const useThemedParser = process.env.PARSER_MODE === 'themed';\n"],
    ['      let chatLeads = 0;\n', '      let chatLeads = 0;\n      const processReceivedMessage = useThemedParser ? await selectMessageProcessor(referenceProcessor, analyzer) : referenceProcessor;\n'],
    // Выбор провайдера добавляет только точки анализа и записи результата в журнал.
    ["import { aiService, type LeadAnalyzer, type ProcessedLead } from './ai';", "import { aiService, type ProcessedLead } from './ai';"],
    ["  analyze: LeadAnalyzer['processLead'] = aiService.processLead,\n", ''],
    ['await analyze(stableText, true)', 'await aiService.processLead(stableText)'],
    ['await analyze(cleaned)', 'await aiService.processLead(cleaned)'],
    ['\n    const analyzer = await aiService.prepare();\n    const referenceProcessor: typeof processMessage = (message, url, title, parseAll, chatLogs) =>\n      processMessage(message, url, title, parseAll, chatLogs, analyzer.processLead);\n    pushLog(logs, analyzer.status);\n', ''],
    ['      const processReceivedMessage = useThemedParser ? await selectMessageProcessor(referenceProcessor, analyzer) : referenceProcessor;', '      const processReceivedMessage = useThemedParser ? await selectMessageProcessor(processMessage) : processMessage;'],
    ['    const analysisSummary = analyzer.summary();\n    if (analysisSummary) pushLog(logs, analysisSummary);\n', ''],
    ['  sync: async (reservedLease?: string): Promise<SyncResult> => {', '  sync: async (): Promise<SyncResult> => {'],
    ['    const leaseToken = reservedLease ?? await acquireParserLease();', '    const leaseToken = await acquireParserLease();'],
    ["    const heartbeat = setInterval(() => {\n      void refreshParserLease(leaseToken).catch(() => console.error('[ПАРСЕР] Не удалось продлить блокировку прохода'));\n    }, 60_000);\n", ''],
    ["      const { message, logs } = result;\n      if (message && !logs.some(log => log.msg.includes(message))) {\n        pushLog(logs, message, 'error');\n      }\n      await saveParserProgress(logs);\n", ''],
    ['      clearInterval(heartbeat);\n', ''],
    ['async function runPlaywrightParse(chatUrl: string, account: ParserAccount, useThemedParser: boolean)', 'async function runPlaywrightParse(chatUrl: string, account: ParserAccount)'],
    ['  const photoEnvironment = useThemedParser ? await photoCaptureEnvironment() : {};', '  const photoEnvironment = await photoCaptureEnvironment();'],
    ["        PARSER_MODE: useThemedParser ? 'themed' : 'reference',\n", ''],
    ["  const useThemedParser = process.env.PARSER_MODE === 'themed';\n", ''],
    ['        worker = await runPlaywrightParse(chatUrl, account, useThemedParser);', '        worker = await runPlaywrightParse(chatUrl, account);'],
    ['      const processReceivedMessage = useThemedParser ? await selectMessageProcessor(processMessage) : processMessage;', '      const processReceivedMessage = await selectMessageProcessor(processMessage);'],
    ["import { saveParserChatResults, saveParserProgress } from './parser-chat-results';", "import { saveParserChatResults } from './parser-chat-results';"],
    ["import { ParserWorkerProgress, stopParserWorker } from './parser-worker-progress';\n", ''],
    ['    const progress = new ParserWorkerProgress<WorkerResult>(chatUrl);\n', ''],
    ["      detached: process.platform !== 'win32',\n", ''],
    ['        PARSER_WORKER_TIMEOUT_MS: String(timeoutMs),\n', ''],
    ["    const collect = (target: 'stdout' | 'stderr', chunk: Buffer | string) => {\n      if (finished) return;", "    const collect = (target: 'stdout' | 'stderr', chunk: Buffer | string) => {"],
    ['stopParserWorker(child);', "child.kill('SIGTERM');", 2],
    ["      if (target === 'stdout') { stdout = next; progress.collect(typeof chunk === 'string' ? chunk : chunk.toString('utf8')); }", "      if (target === 'stdout') stdout = next;"],
    ['progress.recover() || ', '', 4],
    ['`Worker превысил ${timeoutMs} мс; этап: ${progress.stage}`', '`Worker превысил ${timeoutMs} мс`'],
    ['    pushLog(logs, `Начат проход: чатов ${selected.length}`);\n    await saveParserProgress(logs);\n', ''],
    ['      pushLog(logs, `[${item.chat.name}] Начат разбор чата`);\n      await saveParserProgress(logs);\n', ''],
    ["          if (worker.status === 'OK' && worker.error) pushLog(logs, `[${item.chat.name}] ${worker.error}`);\n", ''],
    ['        await saveParserProgress(logs);\n', ''],
    ['      await saveChats([item.chat]);\n      await saveParserProgress(logs);\n', ''],
  ];
  for (const [after, before, count = 1] of changes) {
    if (source.split(after).length - 1 !== count) throw new Error('Изменена точка восстановления: ' + file + ': ' + after);
    source = source.split(after).join(before);
  }
  return source;
}
