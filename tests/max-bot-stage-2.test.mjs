import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import ts from 'typescript';
import { loadTs } from './helpers/load-ts.mjs';

const root = new URL('../', import.meta.url);
const read = (path) => readFile(new URL(path, root), 'utf8');
const require = createRequire(import.meta.url);

async function loadMaxBotModule() {
  const source = await read('src/lib/max-bot.ts');
  const selfContained = source.replace(/from '\@\/lib\/([^']+)'/g, (_, name) => 'from ' + JSON.stringify(new URL('src/lib/' + name + '.ts', root).href));
  const output = ts.transpileModule(selfContained, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import(`data:text/javascript;base64,${Buffer.from(output).toString('base64')}`);
}

test('MAX-ссылки мини-приложения и идентификаторы ограничены безопасным форматом', async () => {
  process.env.MAX_BOT_USERNAME = '@PoDelamBot';
  const bot = await loadMaxBotModule();
  assert.equal(bot.buildMaxMiniAppLink('lead_123-abc'), 'https://max.ru/PoDelamBot?startapp=lead_123-abc');
  assert.equal(bot.normalizeMaxNumericId('000123'), '123');
  assert.equal(bot.normalizeMaxNumericId('0'), null);
  assert.equal(bot.normalizeMaxNumericId('@mychannel'), null);
  assert.equal(bot.normalizeMaxNumericId('max.ru/mychannel'), null);
  assert.equal(bot.normalizeMaxNumericId('9223372036854775807'), '9223372036854775807');
  assert.equal(bot.normalizeMaxNumericId('-9223372036854775808'), '-9223372036854775808');
  assert.equal(bot.normalizeMaxNumericId(123n), '123');
  assert.equal(bot.normalizeMaxNumericId(Number.MAX_SAFE_INTEGER + 1), null);
  assert.equal(bot.normalizeMaxNumericId('9223372036854775808'), null);
  assert.throws(() => bot.buildMaxMiniAppLink('bad payload'));
});

test('MAX добавляет озвучку к анонсу по настройке и сохраняет отправку при её недоступности', async t => {
  const previous = process.env.MAX_BOT_TOKEN;
  process.env.MAX_BOT_TOKEN = 'token-for-test';
  process.env.MAX_BOT_USERNAME = 'PoDelamBot';
  t.after(() => {
    if (previous === undefined) delete process.env.MAX_BOT_TOKEN;
    else process.env.MAX_BOT_TOKEN = previous;
  });
  let enabled = true;
  const bot = loadTs('src/lib/max-bot.ts', {
    '@/lib/redact-contact': require('../src/lib/redact-contact.ts'),
    '@/lib/lead-content': require('../src/lib/lead-content.ts'),
    '@/lib/lead-title': require('../src/lib/lead-title.ts'),
    '@/lib/publication-speech-config': { readPublicationSpeechEnabled: async () => {
      if (enabled === null) throw new Error('Настройка недоступна');
      return enabled;
    } },
  });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    calls.push({ recipient: url.searchParams.toString(), payload: JSON.parse(init.body) });
    return Response.json({ message: { body: { mid: 'max-message' } } });
  });
  const id = '11111111-1111-4111-8111-111111111111';
  const teaser = bot.buildLeadTeaserMessage({ id, title: 'Водитель', rawText: 'Связь +7 999 123-45-67', city: 'Москва', price: 90,
    category: { name: 'Работа', paymentMode: 'LEAD' } });
  for (const [state, recipientType, recipient] of [[true, 'CHAT', '-42'], [false, 'USER', '42'], [null, 'CHAT', '-43']]) {
    enabled = state;
    assert.equal(await bot.sendMaxMessage(recipientType, recipient, teaser), 'max-message');
  }
  const [channel, user, fallback] = calls;
  const buttons = ({ payload }) => payload.attachments[0].payload.buttons.flat();
  assert.equal(channel.recipient, 'chat_id=-42');
  assert.equal(user.recipient, 'user_id=42');
  assert.match(channel.payload.text, /Доступ к контакту: 90 ₽\nКонтакт скрыт до получения лида\.\n\nСвязь/);
  assert.doesNotMatch(channel.payload.text, /Официальное приложение|подписки по кнопке/);
  assert.doesNotMatch(channel.payload.text, /999 123/);
  assert.equal(Object.hasOwn(channel.payload, 'leadSpeechUrl'), false);
  assert.deepEqual(buttons(channel).map(button => button.text), ['В приложение', '🔊 Озвучка']);
  assert.deepEqual(buttons(channel).map(button => button.url), [
    `https://max.ru/PoDelamBot?startapp=lead_${id}`, `https://max.ru/PoDelamBot?startapp=listen_${id}`,
  ]);
  assert.deepEqual(buttons(user), buttons(channel).slice(0, 1));
  assert.deepEqual(buttons(fallback), buttons(user));
});

test('переключатель озвучки по умолчанию включён и сохраняется только администратором своего сайта', async () => {
  const settings = require('../src/lib/publication-speech-settings.ts');
  let value;
  let denied;
  let writes = 0;
  const prisma = { setting: {
    findUnique: async () => value === undefined ? null : { value },
    upsert: async ({ where, update }) => {
      assert.equal(where.key, settings.PUBLICATION_SPEECH_SETTING_KEY);
      value = update.value;
      writes += 1;
    },
  } };
  const config = loadTs('src/lib/publication-speech-config.ts', {
    'server-only': {}, '@/lib/prisma': { prisma }, '@/lib/publication-speech-settings': settings,
  });
  const api = loadTs('src/app/api/admin/publication-speech/route.ts', {
    '@/lib/auth/admin-guard': { adminGuard: async () => denied },
    '@/lib/bounded-json': require('../src/lib/bounded-json.ts'),
    '@/lib/prisma': { prisma },
    '@/lib/publication-speech-config': config,
    '@/lib/publication-speech-settings': settings,
    '@/lib/same-app-origin': { isSameAppOrigin: request => request.headers.get('origin') === 'https://app.example' },
  });
  const post = (enabled, origin = 'https://app.example') => api.POST(new Request('https://app.example/api/admin/publication-speech', {
    method: 'POST', headers: { origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }),
  }));
  assert.deepEqual(await (await api.GET()).json(), { enabled: true });
  denied = new Response(null, { status: 401 });
  assert.equal((await api.GET()).status, 401);
  assert.equal((await post(false)).status, 401);
  denied = null;
  assert.equal((await post(false, 'https://other.example')).status, 403);
  assert.equal((await post('false')).status, 400);
  assert.equal(writes, 0);
  assert.deepEqual(await (await post(false)).json(), { enabled: false });
  assert.deepEqual(await (await api.GET()).json(), { enabled: false });
  assert.deepEqual(await (await post(true)).json(), { enabled: true });
});

test('администратор может включить webhook и обнаружить канал по событию MAX', async () => {
  const [route, bot, webhookSetup, publication, integrations, categories] = await Promise.all([
    read('src/app/api/admin/bot/chats/route.ts'),
    read('src/lib/max-bot.ts'),
    read('scripts/setup-max-webhook.js'),
    read('src/components/MaxPublicationSettings.tsx'),
    read('src/app/(admin)/admin/instance/page.tsx'),
    read('src/app/(admin)/admin/categories/page.tsx'),
  ]);

  assert.match(route, /adminGuard/);
  assert.match(route, /configureMaxWebhookSubscription/);
  assert.match(route, /where: \{ active: true \}/);
  assert.match(bot, /platform-api2\.max\.ru/);
  assert.match(bot, /\/subscriptions/);
  assert.match(bot, /'message_created'/);
  assert.match(bot, /MAX_WEBHOOK_SECRET/);
  assert.match(webhookSetup, /"message_created"/);
  assert.match(integrations, /group\.title === 'MAX'[\s\S]*?<MaxPublicationSettings/);
  assert.match(integrations, /href="\/api\/auth\/max-link"/);
  assert.match(categories, /\/admin\/instance[^'\n]*#max-publication/);
  assert.doesNotMatch(categories, /Начать обнаружение|\/api\/admin\/bot\/chats/);
  assert.match(publication, /Начать обнаружение/);
  assert.match(publication, /Опубликуйте любой новый пост/);
  assert.match(publication, /<select[\s\S]*showcaseChatId/);
  assert.match(publication, /method: 'POST'/);
  assert.match(publication, /knownChatIds/);
  assert.match(publication, /showcaseChatId: detectedChat\.chatId/);
  assert.doesNotMatch(publication, /@mychannel|max\.ru\/chat\//);
});

test('два экрана сохраняют настройки категории через актуальную запись и оставляют её прочие поля', async t => {
  const { maxPublicationOf, updateAdminCategory } = loadTs('src/lib/admin-category-publication.ts', {});
  const categoryId = 'category';
  let stored = {
    id: categoryId, name: 'Спорт', theme: 'news', plusKeywords: 'футбол', ttlMinutes: 120,
    showcaseEnabled: true, showcaseChatId: '-123', showcaseKind: 'PRIVATE',
  };
  let writes = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, '/api/admin/category');
    if (init.method === 'POST') {
      writes += 1;
      stored = JSON.parse(init.body);
      return Response.json(stored);
    }
    return Response.json([stored]);
  });
  const oldForm = { ...stored };
  await updateAdminCategory(categoryId, () => ({ showcaseChatId: '-456' }));
  assert.equal(stored.plusKeywords, 'футбол');
  assert.equal(stored.ttlMinutes, 120);
  assert.equal(stored.showcaseKind, 'PRIVATE');

  await updateAdminCategory(categoryId, current => ({
    ...oldForm, plusKeywords: 'хоккей', ...maxPublicationOf(current),
  }));
  assert.equal(stored.plusKeywords, 'хоккей');
  assert.equal(stored.showcaseChatId, '-456');
  assert.equal(stored.showcaseEnabled, true);

  await updateAdminCategory(categoryId, () => null);
  await assert.rejects(() => updateAdminCategory('missing', () => ({})), /недоступна в текущей теме/);
  assert.equal(writes, 2);
});

test('при групповом сохранении категории с разными каналами сохраняют их, параллельная правка остаётся в силе', async t => {
  const { maxPublicationOf, saveMaxPublication } = loadTs('src/lib/admin-category-publication.ts', {});
  const first = { id: 'sports', name: 'Спорт', showcaseEnabled: true, showcaseChatId: '-123', showcaseKind: 'PUBLIC' };
  const second = { id: 'news', name: 'Разное', showcaseEnabled: true, showcaseChatId: '-456', showcaseKind: 'PUBLIC' };
  const stored = new Map([[first.id, { ...first, plusKeywords: 'футбол' }], [second.id, { ...second, showcaseChatId: '-789' }]]);
  const writes = [];
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    if (init.method === 'POST') {
      const category = JSON.parse(init.body);
      writes.push(category.id);
      stored.set(category.id, category);
      return Response.json(category);
    }
    return Response.json([...stored.values()]);
  });

  const drafts = [first, second].map(category => ({ ...maxPublicationOf(category), showcaseKind: 'PRIVATE' }));
  const saved = await saveMaxPublication(first, drafts[0]);
  const conflict = await saveMaxPublication(second, drafts[1]);
  await saveMaxPublication(first, drafts[0]);
  assert.equal(saved.conflict, false);
  assert.equal(saved.updated.showcaseChatId, '-123');
  assert.equal(saved.updated.showcaseKind, 'PRIVATE');
  assert.equal(saved.updated.plusKeywords, 'футбол');
  assert.equal(conflict.conflict, true);
  assert.equal(conflict.updated.showcaseChatId, '-789');
  assert.equal(conflict.updated.showcaseKind, 'PUBLIC');
  assert.deepEqual(writes, [first.id]);
});

test('проверка связи с MAX различает сбой сети, отклонение токена и никнейм бота', async t => {
  let allowed = false;
  let config = { token: '', username: '' };
  const { GET } = loadTs('src/app/api/admin/integrations/max-connection/route.ts', {
    'next/server': { NextResponse: Response },
    '@/lib/auth/admin-guard': { adminGuard: async () => allowed ? null : new Response(null, { status: 403 }) },
    '@/lib/instance-config': { readMaxLoginConfig: async () => config },
  });
  const errors = ['UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'ENOTFOUND', 'UND_ERR_CONNECT_TIMEOUT'];
  let bot = null;
  const fetchMock = t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, config.token ? 'https://platform-api2.max.ru/me' : 'https://platform-api2.max.ru/subscriptions');
    assert.deepEqual(init.headers, config.token ? { Authorization: config.token } : undefined);
    assert.equal(init.body, undefined);
    assert.equal(init.redirect, 'error');
    const code = errors.shift();
    if (code) throw new TypeError('fetch failed', { cause: { code } });
    if (bot) return Response.json(bot);
    return new Response('Ответ сервиса', { status: 401 });
  });

  assert.equal((await GET()).status, 403);
  assert.equal(fetchMock.mock.callCount(), 0);
  allowed = true;
  for (const kind of ['certificate', 'dns', 'timeout']) {
    assert.deepEqual(await (await GET()).json(), { kind });
  }
  assert.deepEqual(await (await GET()).json(), { kind: 'response', status: 401, usedToken: false });
  config = { token: 'test-token', username: 'EXAMPLE_BOT' };
  assert.deepEqual(await (await GET()).json(), { kind: 'response', status: 401, usedToken: true });
  bot = { is_bot: true, username: 'example_bot', user_id: 123 };
  assert.deepEqual(await (await GET()).json(), { kind: 'bot', username: 'example_bot', matches: true });
  config = { ...config, username: 'other_bot' };
  assert.deepEqual(await (await GET()).json(), { kind: 'bot', username: 'example_bot', matches: false });
  bot = { is_bot: false };
  assert.deepEqual(await (await GET()).json(), { kind: 'invalid' });
});

test('webhook MAX настраивается официальной подпиской и принимает события каналов', async () => {
  process.env.MAX_BOT_TOKEN = 'test-token';
  process.env.MAX_WEBHOOK_SECRET = 'test-secret';
  process.env.NEXT_PUBLIC_APP_URL = 'https://podelam24.ru';
  const bot = await loadMaxBotModule();
  const originalFetch = globalThis.fetch;
  let requestedUrl = '';
  let requestedOptions;

  globalThis.fetch = async (url, options) => {
    requestedUrl = String(url);
    requestedOptions = options;
    assert.equal(options.headers.Authorization, 'test-token');
    return new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  try {
    const webhookUrl = await bot.configureMaxWebhookSubscription();
    const requestBody = JSON.parse(requestedOptions.body);
    assert.equal(webhookUrl, 'https://podelam24.ru/api/webhooks/max');
    assert.match(requestedUrl, /platform-api2\.max\.ru\/subscriptions$/);
    assert.equal(requestedOptions.method, 'POST');
    assert.equal(requestBody.url, webhookUrl);
    assert.equal(requestBody.secret, 'test-secret');
    assert.ok(requestBody.update_types.includes('message_created'));
    assert.ok(requestBody.update_types.includes('bot_added'));

    const webhookRoute = await read('src/app/api/webhooks/max/route.ts');
    assert.match(webhookRoute, /recipient\?\.chat_id/);
    assert.match(webhookRoute, /exactChatIdFromJson\(rawBody\)/);
  } finally {
    globalThis.fetch = originalFetch;
    delete process.env.MAX_BOT_TOKEN;
    delete process.env.MAX_WEBHOOK_SECRET;
    delete process.env.NEXT_PUBLIC_APP_URL;
  }
});

test('сохранение витринного чата проверяет MAX и ставит все NEW-лиды в очередь без дублей', async () => {
  const source = await read('src/app/api/admin/category/route.ts');
  assert.match(source, /maxBotChat\.findUnique/);
  assert.match(source, /knownChat\?\.active/);
  assert.match(source, /prisma\.\$transaction/);
  assert.match(source, /status: \{ in: \['PENDING', 'RETRY', 'FAILED'\] \}/);
  assert.match(source, /status: 'RETRY'/);
  assert.match(source, /attempts: 0/);
  assert.match(source, /tx\.lead\.findMany/);
  assert.match(source, /status: 'NEW', deletedAt: null/);
  assert.match(source, /tx\.botDelivery\.createMany/);
  assert.match(source, /skipDuplicates: true/);
  assert.match(source, /offset \+= 500/);
});

test('тизер не раскрывает контакты, покупка возвращает полный текст', async () => {
  process.env.MAX_BOT_USERNAME = 'PoDelamBot';
  const bot = await loadMaxBotModule();
  const lead = {
    id: '11111111-1111-4111-8111-111111111111',
    title: 'Позвоните +7 999 123-45-67',
    rawText: 'Телефон +7 999 123-45-67, @master, mail@example.ru, https://example.ru/order',
    city: 'Москва',
    price: 100,
    category: { name: 'Грузчики', paymentMode: 'LEAD' },
  };
  const teaser = bot.buildLeadTeaserMessage(lead);
  assert.doesNotMatch(teaser.text, /999 123|@master|mail@example|https:\/\/example/);
  assert.match(teaser.text, /контакт скрыт/i);
  assert.match(teaser.text, /🗂️ Категория: Грузчики/);
  assert.match(teaser.text, /📍 Город: Москва/);
  assert.match(teaser.text, /Доступ к контакту: 100 ₽/);
  assert.match(teaser.attachments[0].payload.buttons[0][0].url, /startapp=lead_/);

  const freeTeaser = bot.buildLeadTeaserMessage({ ...lead, price: 0 });
  assert.match(freeTeaser.text, /Доступ к контакту: бесплатно/);

  const subscriptionTeaser = bot.buildLeadTeaserMessage({
    ...lead,
    category: { ...lead.category, paymentMode: 'SUBSCRIPTION' },
  });
  assert.match(subscriptionTeaser.text, /Доступ к контакту: по подписке PRO/);

  const purchase = bot.buildPurchaseMessage(lead);
  assert.match(purchase.text, /\+7 999 123-45-67/);
  assert.match(purchase.text, /🗂️ Категория: Грузчики/);
  assert.match(purchase.text, /📍 Город: Москва/);
  assert.match(purchase.text, /Доступ к контакту: 100 ₽/);
  assert.match(purchase.attachments[0].payload.buttons[0][0].url, /startapp=purchase_/);
});

test('секрет webhook сравнивается точно', async () => {
  const bot = await loadMaxBotModule();
  assert.equal(bot.verifyMaxWebhookSecret('secret_123', 'secret_123'), true);
  assert.equal(bot.verifyMaxWebhookSecret('secret_124', 'secret_123'), false);
  assert.equal(bot.verifyMaxWebhookSecret(null, 'secret_123'), false);
});

test('сырой MAX webhook не сохраняется и не выдаётся диагностикой', async () => {
  const [webhook, diagnostics] = await Promise.all([
    read('src/app/api/webhooks/max/route.ts'),
    read('src/app/api/dev/bot-status/route.ts'),
  ]);

  assert.doesNotMatch(webhook, /lastWebhook/);
  assert.doesNotMatch(diagnostics, /lastWebhook/);
});

test('этап 2 использует webhook, outbox и транзакционные точки постановки', async () => {
  const [webhook, outbox, parser, ingest, purchase, cron, migration] = await Promise.all([
    read('src/app/api/webhooks/max/route.ts'),
    read('src/services/bot-outbox.ts'),
    read('src/services/max-parser.ts'),
    read('src/app/api/ingest/route.ts'),
    read('src/app/api/buy-lead/route.ts'),
    read('scripts/cron.js'),
    read('prisma/migrations/20260823020000_stage_2_max_bot/migration.sql'),
  ]);
  assert.match(webhook, /x-max-bot-api-secret/i);
  assert.match(webhook, /bot_started/);
  assert.match(outbox, /skipDuplicates: true/);
  assert.match(outbox, /status: 'PROCESSING'/);
  assert.match(outbox, /status: willRetry \? 'RETRY' : 'FAILED'/);
  assert.match(parser, /createLeadWithDeliveries/);
  assert.match(ingest, /createLeadWithDeliveries/);
  assert.match(purchase, /enqueuePurchaseDelivery/);
  assert.match(cron, /\/api\/internal\/bot\/dispatch/);
  assert.match(cron, /setInterval\(pollBot, 5_000\)/);
  assert.match(migration, /UNIQUE INDEX "BotDelivery_deduplicationKey_key"/);
  assert.doesNotMatch(migration, /DROP TABLE|DROP COLUMN|TRUNCATE/i);
});

test('длинное сообщение MAX сохраняет дословный фрагмент и явно ведёт к полному объявлению', async () => {
  process.env.MAX_BOT_USERNAME = 'PoDelamBot';
  const bot = await loadMaxBotModule();
  const lead = {
    id: 'long-text', title: 'Посторонний старый заголовок', city: 'Подольск', price: 100,
    category: { name: 'Грузчики', paymentMode: 'SINGLE' },
    rawText: 'Требуются грузчики.\nОплата 4 500 ₽, ночная смена — 4 800 ₽.\n' +
      'Проезд не компенсируется. '.repeat(220) + '\nТелефон: +7 999 123-45-67\n67\n14:13\n💬 Комментарии',
  };
  const teaser = bot.buildLeadTeaserMessage(lead);
  const purchase = bot.buildPurchaseMessage(lead);
  for (const payload of [teaser, purchase]) {
    assert(payload.text.length <= 4000);
    assert.match(payload.text, /Оплата 4 500 ₽, ночная смена — 4 800 ₽/);
    assert.doesNotMatch(payload.text, /Посторонний старый|💬 Комментарии/);
  }
  assert.match(teaser.text, /…$/);
  assert.doesNotMatch(teaser.text, /999 123-45-67/);
  assert.match(purchase.text, /Показан фрагмент. Полное объявление — в приложении/);
});

test('объявление до лимита MAX передаётся полностью и не сокращается до 1200 символов', async () => {
  process.env.MAX_BOT_USERNAME = 'PoDelamBot';
  const bot = await loadMaxBotModule();
  const rawText = 'Сотрудник на производство одежды.\n' + 'Точные условия. '.repeat(100) + '\nПитание предоставляется.';
  const payload = bot.buildLeadTeaserMessage({
    id: 'full-text', title: 'Плохой заголовок', city: 'Москва', price: 0,
    category: { name: 'Работа', paymentMode: 'SINGLE' }, rawText,
  });
  assert(payload.text.includes(rawText));
  assert.match(payload.text, /Питание предоставляется\.$/);
  assert.doesNotMatch(payload.text, /Показан фрагмент/);
  assert.match(payload.text, /Доступ к контакту: бесплатно/);

  const welcome = bot.buildWelcomeMessage();
  assert.doesNotMatch(welcome.text, /ПО ДЕЛАМ/i);
  assert.match(welcome.text, /Добро пожаловать/);
});
