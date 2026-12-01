import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './helpers/load-ts.mjs';
import * as categoryRules from '../src/lib/lead-category.ts';
import * as titles from '../src/lib/lead-title.ts';
import * as contacts from '../src/lib/redact-contact.ts';
import * as dates from '../src/lib/lead-date.ts';
import * as sourceLinks from '../src/lib/lead-source-link.ts';
import * as messagePolicy from '../src/lib/parser-message-policy.ts';
import * as content from '../src/lib/lead-content.ts';
import * as moderation from '../src/lib/lead-moderation.ts';
import * as locations from '../src/lib/lead-location.ts';

const rules = [{ id: 'cleaning', slug: 'cleaning', name: 'Уборка', active: true, plusKeywords: 'уборщица, уборка', minusKeywords: 'обучение', leadPrice: 100 }];
const aiSettings = loadTs('src/lib/ai-analysis-settings.ts', {});
const completions = loadTs('src/lib/ai-chat-completion.ts', {});
const secrets = loadTs('src/lib/security/secret-mask.ts', {});
const position = loadTs('src/lib/position-api.ts', { 'server-only': {}, '@/lib/ai-chat-completion': completions });
const themes = loadTs('src/lib/application-theme.ts', {});

function harness({ categories = rules, aiFailure = false, processed = null, settings = {} } = {}) {
  const leads = [];
  const seen = new Set();
  const prisma = {
    setting: { findMany: async ({ where }) => where.key.in.filter(key => Object.hasOwn(settings, key)).map(key => ({ key, value: settings[key] })) },
    category: {
      findMany: async ({ where }) => categories.filter(category => !where.active || category.active),
      findFirst: async ({ where }) => categories.find(category => where.OR.some(rule => rule.slug === category.slug || rule.name === category.name)) || null,
      upsert: async () => ({ id: 'other', leadPrice: 50 }),
    },
    lead: { findUnique: async ({ where }) => leads.find(lead => lead.fingerprint === where.fingerprint) || null, findFirst: async () => null },
    parserSeenMessage: {
      findUnique: async ({ where }) => seen.has(where.fingerprint) ? { fingerprint: where.fingerprint } : null,
      upsert: async ({ where }) => { seen.add(where.fingerprint); return where; },
    },
  };
  const { aiService } = loadTs('src/services/ai.ts', {
    '@/lib/prisma': { prisma }, '@/lib/lead-category': categoryRules, '@/lib/lead-title': titles,
    '@/lib/redact-contact': contacts, '@/lib/lead-content': content, '@/lib/lead-moderation': moderation,
    '@/lib/ai-analysis-settings': aiSettings, '@/lib/ai-chat-completion': completions,
    '@/lib/position-api': position, '@/lib/security/secret-mask': secrets,
    '@/lib/application-theme': themes, '@/lib/lead-location': locations,
  });
  const api = loadTs('src/services/max-parser.ts', {
    './parser-chat-results': { saveParserChatResults: async () => {}, saveParserProgress: async () => {} },
    './parser-worker-progress': loadTs('src/services/parser-worker-progress.ts', {}),
    './lead-media': { photoCaptureEnvironment: async () => ({ PARSER_CAPTURE_PHOTOS: '0' }) },
    './themed-message-processor': { selectMessageProcessor: async legacy => legacy },
    '@/lib/prisma': { prisma }, '@/lib/parser-lease': {},
    '@/lib/parser-accounts': { safeParserError: error => String(error) },
    '@/lib/max-chat-url': {}, '@/lib/application-theme': themes, '@/lib/lead-title': titles, '@/lib/parser-message-policy': messagePolicy,
    '@/lib/python-runtime': {}, '@/lib/redact-contact': contacts, '@/lib/lead-date': dates,
    '@/lib/lead-source-link': sourceLinks,
    './bot-outbox': { createLeadWithDeliveries: async lead => { leads.push(lead); } },
    './ai': { aiService },
  }, 'export const processMessageForTest = processMessage;');
  const logs = [];
  return { leads, seen, logs, prepare: aiService.prepare, run: (text, parseAll = false, id = 'message-1', analyzer) => api.processMessageForTest(
    { text, id }, 'https://max.ru/test_source', 'Тестовый чат', parseAll, logs, analyzer?.processLead ?? ((rawText, all) => {
      if (aiFailure) throw new Error('Тестовая недоступность анализа');
      return processed || aiService.processLead(rawText, all);
    }),
  ) };
}

test('Целевые: совпавшая заявка сохраняется один раз и передаётся в доставку', async () => {
  const app = harness();
  const text = 'Требуется уборщица в офис, контакт +7 999 123-45-67';
  assert.equal(await app.run(text), true);
  assert.equal(await app.run(text), false);
  assert.equal(app.leads.length, 1);
  assert.equal(app.leads[0].categoryId, 'cleaning');
  assert.equal(app.leads[0].allowContactless, false);
});

test('исходные Целевые: отсутствие совпадения категории само по себе не отклоняет качественную заявку', async () => {
  for (const [text, options] of [
    ['Требуется фотограф на мероприятие, контакт +7 999 123-45-67', {}],
    ['Требуется уборщица, обучение обязательно, контакт +7 999 123-45-67', {}],
    ['Требуется уборщица в офис, контакт +7 999 123-45-67', { categories: rules.map(rule => ({ ...rule, active: false })) }],
    ['Требуется уборщица в офис, контакт +7 999 123-45-67', { categories: [] }],
  ]) {
    const app = harness(options);
    assert.equal(await app.run(text), true);
    assert.equal(app.leads.length, 1);
    assert.equal(app.leads[0].categoryId, 'other');
    assert.equal(app.seen.size, 0);
  }
});

test('Все: отсутствие категории, контакта, низкая оценка и ошибка анализа не препятствуют сохранению', async () => {
  for (const options of [{}, { aiFailure: true }, { processed: { category: 'other', categoryMatched: false, isSpam: true, score: 0 } }]) {
    const app = harness(options);
    const text = 'Фотографии с городского праздника';
    assert.equal(await app.run(text, true), true);
    assert.equal(app.leads[0].rawText, text);
    assert.equal(app.leads[0].allowContactless, true);
    assert.equal(await app.run(text, true), false);
    assert.equal(app.leads.length, 1);
  }
});

test('Целевые сохраняют проверки контактов, антиспама и оценки; Все отбрасывают служебные сообщения', async () => {
  const noContact = harness();
  assert.equal(await noContact.run('Требуется уборщица в офис без указанных контактов'), false);
  for (const processed of [{ isSpam: true, score: 80 }, { isSpam: false, score: 10 }]) {
    const app = harness({ processed: { ...processed, category: 'cleaning', categoryMatched: true } });
    assert.equal(await app.run('Требуется уборщица в офис +7 999 123-45-67'), false);
    assert.equal(app.leads.length, 0);
  }
  const all = harness();
  assert.equal(await all.run('Сообщение удалено', true), false);
  assert.equal(all.leads.length, 0);
});

test('каждый выбранный провайдер анализирует оба режима, а оценка отклоняет сообщение только в Целевых', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url);
    const request = JSON.parse(options.body);
    assert.equal(request.model, expected.model);
    assert.equal(options.headers.Authorization, `Bearer ${expected.apiKey}`);
    assert.equal(options.redirect, 'error');
    const input = JSON.parse(request.messages[1].content);
    assert.equal(input.hasContact, true);
    assert.doesNotMatch(input.text, /999 123/);
    const relevant = !input.text.includes('Поболтаем');
    return Response.json({
      choices: [{ message: { content: JSON.stringify({ category: 'cleaning', isRelevant: relevant, isSpam: false, score: 91 }) } }],
      usage: { total_tokens: 117 },
    });
  });
  const oldSecret = process.env.AUTH_SESSION_SECRET;
  process.env.AUTH_SESSION_SECRET = 'parser-analysis-test-session-secret-123456';
  t.after(() => {
    if (oldSecret === undefined) delete process.env.AUTH_SESSION_SECRET;
    else process.env.AUTH_SESSION_SECRET = oldSecret;
  });
  const keys = { maks_ai_api_key: 'sk-test-deepseek', [secrets.POSITION_API_SETTING_KEY]: position.encryptPositionApiConfig({ apiKey: 'sk-test-position', model: 'deepseek-v4-pro' }) };
  const calls = [];
  let expected;
  const text = 'Поболтаем об уборке, телефон +7 999 123-45-67';
  const disabled = harness({ settings: { ...keys, maks_ai_enabled: 'false', maks_ai_provider: 'position-api' } });
  const disabledAnalyzer = await disabled.prepare();
  assert.equal(await disabled.run(text, false, 'local', disabledAnalyzer), true);
  assert.equal(await disabled.run('Обсуждение без контактов', true, 'public', disabledAnalyzer), true);
  assert.equal(disabledAnalyzer.summary(), null);
  assert.equal(calls.length, 0);

  for (const [provider, apiKey, model, url] of [
    ['deepseek', 'sk-test-deepseek', 'deepseek-flash', 'https://api.deepseek.com/chat/completions'],
    ['position-api', 'sk-test-position', 'deepseek-v4-pro', 'https://positionapi.top/v1/chat/completions'],
  ]) {
    expected = { apiKey, model };
    calls.length = 0;
    const app = harness({ settings: { ...keys, maks_ai_enabled: 'true', maks_ai_provider: provider } });
    const analyzer = await app.prepare();
    assert.equal(analyzer.enabled, true);
    assert.equal(await app.run(text, false, 'target', analyzer), false);
    assert.equal(await app.run(text, true, 'all', analyzer), true);
    assert.equal(await app.run(text, true, 'all', analyzer), false);
    const request = 'После ремонта нужно привести помещение в порядок, +7 999 123-45-67';
    assert.equal(await app.run(request, false, 'relevant', analyzer), true);
    assert.equal(await app.run('Нужна помощь с уборкой, без контакта', false, 'no-contact', analyzer), false);
    assert.deepEqual(calls, [url, url, url]);
    assert.equal(app.leads[0].rawText, text);
    assert.deepEqual(app.leads.map(lead => lead.categoryId), ['cleaning', 'cleaning']);
    assert.match(analyzer.summary(), /запросов 3, разобрано 3, токенов модели по ответам: 351/);
  }
});

test('ошибка выбранного провайдера завершает проход локально и сохраняет исключающие слова', async t => {
  const settings = { maks_ai_enabled: 'true', maks_ai_provider: 'deepseek', maks_ai_api_key: 'sk-test-deepseek' };
  const calls = [];
  let fails = false;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url);
    if (fails) return new Response(null, { status: 503 });
    assert.doesNotMatch(JSON.parse(options.body).messages[0].content, /"id":"cleaning"/);
    return Response.json({ choices: [{ message: { content: JSON.stringify({ category: 'cleaning', isRelevant: true, isSpam: false, score: 91 }) } }] });
  });
  const app = harness({ settings });
  const analyzer = await app.prepare();
  assert.equal(await app.run('Требуется уборщица, обучение обязательно, +7 999 123-45-67', false, 'excluded', analyzer), true);
  assert.equal(app.leads[0].categoryId, 'other');
  fails = true;
  assert.equal(await app.run('Требуется уборщица в офис +7 999 123-45-67', false, 'first', analyzer), true);
  assert.equal(await app.run('Требуется уборщица на склад +7 999 123-45-67', true, 'fallback', analyzer), true);
  assert.deepEqual(calls, Array(2).fill(aiSettings.DEEPSEEK_COMPLETIONS_URL));
  assert.deepEqual(app.leads.slice(1).map(lead => lead.categoryId), ['cleaning', 'cleaning']);
  assert.match(analyzer.summary(), /запросов 2, разобрано 0.*локальные правила/);
});

test('PositionAPI повторяет первый тайм-аут один раз за тематический проход', async t => {
  const oldSecret = process.env.AUTH_SESSION_SECRET;
  process.env.AUTH_SESSION_SECRET = 'parser-position-timeout-session-secret';
  t.after(() => {
    if (oldSecret === undefined) delete process.env.AUTH_SESSION_SECRET;
    else process.env.AUTH_SESSION_SECRET = oldSecret;
  });
  const settings = {
    application_theme: 'jobs', maks_ai_enabled: 'true', maks_ai_provider: 'position-api',
    [secrets.POSITION_API_SETTING_KEY]: position.encryptPositionApiConfig({ apiKey: 'sk-test-position', model: 'deepseek-v4-pro' }),
  };
  let timeouts = new Set([1, 4]);
  const requests = [];
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://positionapi.top/v1/chat/completions');
    requests.push(options.body);
    if (timeouts.has(requests.length)) return new Response(null, { status: 504 });
    return Response.json({
      choices: [{ message: { content: JSON.stringify({ category: 'cleaning', isRelevant: true, isSpam: false, score: 90 }) } }],
    });
  });

  const firstText = 'Нужно привести в порядок офис';
  const nextText = 'После ремонта нужно привести в порядок помещение';
  const app = harness({ settings });
  const analyzer = await app.prepare();
  assert.equal((await analyzer.processLead(firstText, true)).category, 'cleaning');
  assert.equal(requests[0], requests[1]);
  assert.equal((await analyzer.processLead(nextText, false)).category, 'cleaning');
  assert.match(analyzer.summary(), /запросов 3, разобрано 2.*повторов после тайм-аута: 1/);
  assert.doesNotMatch(analyzer.summary(), /локальные правила/);
  assert.equal((await analyzer.processLead('Уборка склада', true)).analyzedByAi, undefined);
  assert.equal((await analyzer.processLead('Уборка дома', true)).analyzedByAi, undefined);
  assert.equal(fetchMock.mock.callCount(), 4);
  assert.match(analyzer.summary(), /запросов 4, разобрано 2.*локальные правила/);

  requests.length = 0;
  timeouts = new Set([1, 2]);
  const nextPass = await app.prepare();
  assert.equal((await nextPass.processLead(firstText, true)).analyzedByAi, undefined);
  assert.equal((await nextPass.processLead(nextText, true)).analyzedByAi, undefined);
  assert.equal(requests.length, 2);
  assert.match(nextPass.summary(), /запросов 2, разобрано 0.*повторов после тайм-аута: 1.*локальные правила/);
});

test('журнал различает отсутствующий ключ, несохранённую модель и ошибку чтения ключа', async t => {
  const oldSecret = process.env.AUTH_SESSION_SECRET;
  process.env.AUTH_SESSION_SECRET = 'parser-position-diagnostics-session-secret';
  t.after(() => {
    if (oldSecret === undefined) delete process.env.AUTH_SESSION_SECRET;
    else process.env.AUTH_SESSION_SECRET = oldSecret;
  });
  const requests = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('Без готовой настройки сетевых запросов быть не должно');
  });
  const base = { maks_ai_enabled: 'true', maks_ai_provider: 'position-api' };
  for (const [stored, message] of [
    [undefined, /сохраните API-ключ/],
    [position.encryptPositionApiConfig({ apiKey: 'sk-test-position', model: null }), /выберите и сохраните модель/],
    ['повреждённая запись', /сохранённый ключ не удалось открыть/],
  ]) {
    const settings = stored ? { ...base, [secrets.POSITION_API_SETTING_KEY]: stored } : base;
    const analyzer = await harness({ settings }).prepare();
    assert.equal(analyzer.enabled, false);
    assert.match(analyzer.status, /PositionAPI/);
    assert.match(analyzer.status, message);
    assert.equal((await analyzer.processLead('Нужна уборщица в офис', true)).analyzedByAi, undefined);
  }
  assert.equal(requests.mock.callCount(), 0);
});

test('PositionAPI получает профессию в описании и сохраняет рубрику и город для обоих режимов', async t => {
  const oldSecret = process.env.AUTH_SESSION_SECRET;
  process.env.AUTH_SESSION_SECRET = 'parser-welding-test-session-secret-123456';
  t.after(() => {
    if (oldSecret === undefined) delete process.env.AUTH_SESSION_SECRET;
    else process.env.AUTH_SESSION_SECRET = oldSecret;
  });
  const config = position.encryptPositionApiConfig({ apiKey: 'sk-test-welding', model: 'deepseek-v4-pro' });
  const settings = { maks_ai_enabled: 'true', maks_ai_provider: 'position-api', application_theme: 'jobs', [secrets.POSITION_API_SETTING_KEY]: config };
  const categories = [...rules, {
    id: 'welding', slug: 'welding', name: 'Сварщики', active: true, plusKeywords: 'ручная дуговая сварка', leadPrice: 100,
  }];
  const text = 'Ночная смена на производстве\nНа объекте в Коврове нужны сварщики для сборки металлоконструкций.\nКонтакт +7 999 123-45-67';
  const requests = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://positionapi.top/v1/chat/completions');
    const { messages, model } = JSON.parse(options.body);
    assert.equal(model, 'deepseek-v4-pro');
    assert.match(messages[0].content, /Тематика ленты: Работа/);
    assert.match(messages[0].content, /"id":"welding","name":"Сварщики"/);
    const source = JSON.parse(messages[1].content).text;
    assert.doesNotMatch(source.split('\n')[0], /свар/iu);
    assert.match(source, /в Коврове нужны сварщики/);
    assert.doesNotMatch(source, /999 123-45-67/);
    return Response.json({
      choices: [{ message: { content: JSON.stringify({ category: 'welding', city: 'г. Ковров', isRelevant: true, isSpam: false, score: 90 }) } }],
      usage: { total_tokens: 182 },
    });
  });
  assert.equal(categoryRules.classifyLeadCategory(text, categories).matched, false);
  for (const parseAll of [false, true]) {
    const app = harness({ categories, settings });
    const analyzer = await app.prepare();
    assert.equal(await app.run(text, parseAll, 'first', analyzer), true);
    assert.equal(app.leads[0].categoryId, 'welding');
    assert.equal(app.leads[0].city, 'Ковров');
    assert.equal(locations.leadLocationLabel(app.leads[0].rawText, app.leads[0].city), 'Ковров');
    assert.match(analyzer.summary(), /запросов 1, разобрано 1, токенов модели по ответам: 182/);
    const secondPass = await app.prepare();
    assert.equal(await app.run(text, parseAll, 'first', secondPass), false);
    assert.match(secondPass.summary(), /запросов 0.*Нет новых сообщений/);
  }
  assert.equal(requests.mock.callCount(), 2);
});
