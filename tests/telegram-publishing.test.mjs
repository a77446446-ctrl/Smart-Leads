import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { FormData, ProxyAgent, Request as UndiciRequest } from 'undici';
import { loadTs } from './helpers/load-ts.mjs';
import * as themes from '../src/lib/application-theme.ts';
import * as leadContent from '../src/lib/lead-content.ts';
import * as leadLocation from '../src/lib/lead-location.ts';
import * as contacts from '../src/lib/redact-contact.ts';
import * as leadMedia from '../src/lib/lead-media.ts';
import * as imageUpload from '../src/lib/image-upload.ts';
import * as publicationLinks from '../src/lib/publication-links.ts';

const settings = loadTs('src/lib/telegram-publishing-settings.ts', { '@/lib/application-theme': themes });
const routing = loadTs('src/lib/messenger-publication.ts', { '@/lib/application-theme': themes });
const loadPublishing = telegramHttp => loadTs('src/lib/telegram-bot-publishing.ts', {
  'server-only': {},
  '@/lib/auth/telegram-http': telegramHttp,
  '@/lib/lead-content': leadContent,
  '@/lib/lead-location': leadLocation,
  '@/lib/redact-contact': contacts,
  '@/lib/telegram-publishing-settings': settings,
  '@/lib/publication-links': publicationLinks,
});
const { checkTelegramPublicationAccess, sendTelegramPublication, telegramPublicationMessage, TelegramPublishError } = loadPublishing(
  loadTs('src/lib/auth/telegram-http.ts', {
    'server-only': {},
    undici: { FormData, ProxyAgent, fetch: (...args) => globalThis.fetch(...args) },
  }),
);

const token = '123456789:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const chatId = '-1001234567890';
const origin = 'https://leads.example.test';

test('публикация Telegram принимает группу, канал и выбранные темы', () => {
  assert.ok(settings.isTelegramBotToken(token));
  assert.ok(!settings.isTelegramBotToken(token + '/sendMessage'));
  assert.ok(settings.isTelegramGroupId(chatId));
  assert.ok(settings.isTelegramGroupId('-12345'));
  assert.ok(!settings.isTelegramGroupId('12345'));
  assert.ok(!settings.isTelegramGroupId('-9007199254740992'));
  assert.ok(settings.isTelegramEmojiId('5368324170671202286'));
  assert.ok(!settings.isTelegramEmojiId('🗞️'));
  assert.deepEqual(settings.parseTelegramThemes('news,jobs,news'), ['news', 'jobs']);
  assert.deepEqual(settings.parseTelegramThemes(''), []);
  assert.throws(() => settings.parseTelegramThemes('unknown'));
});

test('Telegram скрывает закрытый контакт, ограничивает длину и ведёт на карточку', () => {
  const lead = {
    id: 'public-id', title: 'Вакансия водителя', rawText: 'Позвонить +79991234567 или @contact_me\n' + '🚚Вакансия. '.repeat(700),
    city: 'Москва', accessMode: 'CONTACT', publicationTheme: 'jobs', category: { name: 'Водители', theme: 'jobs' },
  };
  const message = telegramPublicationMessage(lead, origin);
  assert.doesNotMatch(message.text, /79991234567|@contact_me/);
  assert.ok(message.text.length <= 4096);
  assert.match(message.text, /…\n\n📍 Город: Москва$/);
  assert.equal(message.button.text, 'Контакт в приложении');
  assert.equal(message.button.url, `${origin}/dashboard?lead=public-id`);
  assert.equal(message.button.style, undefined);
  assert.equal(message.speechButton.style, 'primary');
  assert.equal(message.speechButton.url, `${origin}/dashboard?lead=public-id&listen=1`);

  const news = telegramPublicationMessage({ ...lead, title: '🎨 Открылась выставка', rawText: '🎨 Открылась выставка:\nПублика принимает участие.', accessMode: 'PUBLIC', publicationTheme: 'news' }, origin);
  assert.equal(news.button.text, 'В приложение');
  assert.equal(news.text.match(/Открылась выставка/g)?.length, 1);
  for (const [content, entities] of [[news.text, news.entities], [news.caption, news.captionEntities]]) {
    assert.match(content.replaceAll('\r\n', '\n'), /^【Водители】\n\n🎨 Открылась выставка\n\nПублика принимает участие\.\n\n📍 Город: Москва$/);
    assert.deepEqual(entities.map(({ offset, length, type }) => [type, content.slice(offset, offset + length)]),
      [['bold', '【Водители】'], ['bold', '🎨 Открылась выставка']]);
  }
  assert.ok(message.caption.length <= 1024);
  assert.match(message.caption, /…\r\n\r\n📍 Город: Москва$/);
  assert.doesNotMatch(message.caption, /79991234567|@contact_me/);
  assert.doesNotMatch(telegramPublicationMessage({ ...lead, city: 'Не указан' }, origin).text, /Город:/);
});

test('Telegram отправляет сообщение в указанный чат и различает лимит и неоднозначную ошибку', async context => {
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true, result: { message_id: 1 } }));
  await sendTelegramPublication(token, chatId, 'Текст лида');
  const [url, options] = fetchMock.mock.calls[0].arguments;
  assert.equal(new URL(url).origin, 'https://api.telegram.org');
  assert.equal(options.redirect, 'error');
  assert.equal(JSON.parse(options.body).chat_id, chatId);
  assert.ok(!options.body.includes(token));

  fetchMock.mock.mockImplementation(async () => Response.json({ ok: false, parameters: { retry_after: 25 } }, { status: 429 }));
  await assert.rejects(sendTelegramPublication(token, chatId, 'Текст лида'), error => error.retryAfterSeconds === 25);

  fetchMock.mock.mockImplementation(async () => { throw new Error(url); });
  await assert.rejects(sendTelegramPublication(token, chatId, 'Текст лида'), error => {
    assert.ok(!error.message.includes(token));
    return error.retryAfterSeconds === null;
  });
});

test('проверка Telegram читает права бота в канале и группе без отправки сообщения', async context => {
  let chat = { title: 'Новости 24', type: 'channel' };
  let member = { status: 'administrator', can_post_messages: true };
  const fetchMock = context.mock.method(globalThis, 'fetch', async (url, options) => {
    const method = new URL(url).pathname.split('/').at(-1);
    const request = JSON.parse(options.body);
    if (method === 'getMe') return Response.json({ ok: true, result: { id: 123, username: 'smart_leads_bot' } });
    assert.equal(request.chat_id, chatId);
    if (method === 'getChat') return Response.json({ ok: true, result: chat });
    assert.equal(method, 'getChatMember');
    assert.equal(request.user_id, 123);
    return Response.json({ ok: true, result: member });
  });

  assert.deepEqual(await checkTelegramPublicationAccess(token, chatId), { botUsername: 'smart_leads_bot', chatTitle: 'Новости 24' });
  assert.equal(fetchMock.mock.callCount(), 3);
  member = { status: 'administrator', can_post_messages: false };
  await assert.rejects(checkTelegramPublicationAccess(token, chatId), /право публикации в канале/);
  chat = { title: 'Обсуждения', type: 'supergroup', permissions: { can_send_messages: true } };
  member = { status: 'member' };
  assert.equal((await checkTelegramPublicationAccess(token, chatId)).chatTitle, 'Обсуждения');
  member = { status: 'restricted', is_member: false, can_send_messages: true };
  await assert.rejects(checkTelegramPublicationAccess(token, chatId), /право отправлять сообщения в группе/);

  fetchMock.mock.mockImplementation(async () => Response.json({ ok: false, description: token }, { status: 401 }));
  await assert.rejects(checkTelegramPublicationAccess(token, chatId), error => /BotFather/.test(error.message) && !error.message.includes(token));
});

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jGioAAAAASUVORK5CYII=', 'base64');

test('фото загружается в одном посте с подписью и кнопкой, а отказ файла допускает отправку текста', async context => {
  const message = telegramPublicationMessage({
    id: 'public-id', title: 'Открылась выставка', rawText: 'Короткая новость.', city: '',
    accessMode: 'PUBLIC', publicationTheme: 'news', category: { name: 'Культура', theme: 'news' },
  }, origin);
  const photo = new Blob([PNG], { type: 'image/png' });
  const success = () => Response.json({ ok: true, result: { message_id: 1 } });
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => success());
  const plainButton = { ...message.button, text: '👆 В приложение' };

  await sendTelegramPublication(token, chatId, message, photo);
  assert.equal(fetchMock.mock.callCount(), 1);
  const [url, options] = fetchMock.mock.calls[0].arguments;
  assert.match(url, /\/sendPhoto$/);
  const multipart = new UndiciRequest(url, options);
  assert.match(multipart.headers.get('content-type'), /^multipart\/form-data; boundary=/);
  const form = await multipart.formData();
  assert.equal(form.get('chat_id'), chatId);
  assert.equal(form.get('photo').name, 'photo.png');
  assert.deepEqual(Buffer.from(await form.get('photo').arrayBuffer()), PNG);
  assert.equal(form.get('caption'), message.caption);
  assert.deepEqual(JSON.parse(form.get('caption_entities')), message.captionEntities);
  assert.deepEqual(JSON.parse(form.get('reply_markup')).inline_keyboard, [[plainButton, message.speechButton]]);

  fetchMock.mock.mockImplementation(async url => url.endsWith('/sendPhoto')
    ? Response.json({ ok: false, description: 'Bad Request: IMAGE_PROCESS_FAILED' }, { status: 400 })
    : success());
  await sendTelegramPublication(token, chatId, message, photo);
  const [fallbackUrl, fallbackOptions] = fetchMock.mock.calls.at(-1).arguments;
  assert.match(fallbackUrl, /\/sendMessage$/);
  assert.equal(JSON.parse(fallbackOptions.body).text, message.text);
  assert.deepEqual(JSON.parse(fallbackOptions.body).reply_markup.inline_keyboard, [[plainButton, message.speechButton]]);
  assert.equal(fetchMock.mock.callCount(), 3);

  fetchMock.mock.mockImplementation(async () => { throw new Error('Сетевой сбой'); });
  await assert.rejects(sendTelegramPublication(token, chatId, message, photo), error => error.retryAfterSeconds === null);
  assert.equal(fetchMock.mock.callCount(), 4);

  const branded = { ...message, appEmojiId: '5368324170671202286' };
  fetchMock.mock.mockImplementation(async (url, options) => {
    assert.match(url, /\/sendPhoto$/);
    const [[openButton]] = JSON.parse(options.body.get('reply_markup')).inline_keyboard;
    return openButton.icon_custom_emoji_id ? Response.json({ ok: false, description: 'Bad Request: BUTTON_CUSTOM_EMOJI_INVALID' }, { status: 400 }) : success();
  });
  await sendTelegramPublication(token, chatId, branded, photo);
  const [withIcon, withoutIcon] = fetchMock.mock.calls.slice(-2).map(({ arguments: [, options] }) => JSON.parse(options.body.get('reply_markup')).inline_keyboard);
  assert.deepEqual(withIcon, [[{ ...message.button, icon_custom_emoji_id: branded.appEmojiId }, message.speechButton]]);
  assert.deepEqual(withoutIcon, [[plainButton, message.speechButton]]);
  fetchMock.mock.mockImplementation(async () => { throw new Error('Сетевой сбой'); });
  await assert.rejects(sendTelegramPublication(token, chatId, branded, photo), error => error.retryAfterSeconds === null);
  assert.equal(fetchMock.mock.callCount(), 7);
});

test('фоновая доставка берёт первую читаемую фотографию публичной новости и скрывает фото закрытого лида', async context => {
  const directory = await mkdtemp(join(tmpdir(), 'smart-leads-telegram-'));
  const previous = process.env.LEAD_MEDIA_DIR;
  process.env.LEAD_MEDIA_DIR = directory;
  context.after(async () => {
    if (previous === undefined) delete process.env.LEAD_MEDIA_DIR;
    else process.env.LEAD_MEDIA_DIR = previous;
    await rm(directory, { recursive: true, force: true });
  });
  const photoId = 'c2f58188-b3b2-4975-8c81-7c00000df55b';
  await mkdir(join(directory, 'files'));
  await writeFile(leadMedia.mediaPath(photoId), PNG);

  const lead = {
    id: 'public-id', title: 'Открылась выставка', rawText: 'Публика принимает участие.', city: '',
    accessMode: 'PUBLIC', publicationTheme: 'news', category: { name: 'Культура', theme: 'news' },
    media: [
      { id: 'c2f58188-b3b2-4975-8c81-7c00000df55a', mimeType: 'image/png', bytes: PNG.length },
      { id: photoId, mimeType: 'image/png', bytes: PNG.length },
    ],
  };
  const selected = [];
  const updates = [];
  let speechEnabled = true;
  const rule = { theme: 'news', revision: 'v1', enabled: true, mode: 'selected', categoryIds: ['crime'], chatId, since: '2026-12-01T00:00:00.000Z' };
  let revision = 'v1';
  const { publishNextTelegramLead } = loadTs('src/services/telegram-publisher.ts', {
    'server-only': {},
    '@/lib/app-origin': { getAppOrigin: () => origin },
    '@/lib/image-upload': imageUpload,
    '@/lib/instance-config': { readTelegramPublishingConfig: async () => ({ token, chatId, enabled: true, themes: ['news'], appEmojiId: '5368324170671202286' }) },
    '@/lib/lead-media': leadMedia,
    '@/lib/messenger-publication': routing,
    '@/lib/publication-speech-config': { readPublicationSpeechEnabled: async () => speechEnabled },
    '@/lib/telegram-publishing-settings': settings,
    '@/lib/telegram-bot-publishing': { sendTelegramPublication, telegramPublicationMessage, TelegramPublishError },
    '@/lib/prisma': { prisma: {
      $transaction: operation => operation({
        $queryRaw: async () => [{ acquired: true }],
        setting: { findMany: async () => [
          { key: themes.APPLICATION_THEME_SETTING_KEY, value: 'news' },
          { key: routing.publicationThemeRevisionKey, value: revision },
          { key: routing.publicationRuleKey('telegram'), value: JSON.stringify(rule) },
        ] },
        telegramDelivery: { updateMany: async () => {}, findFirst: async () => null, upsert: async () => {} },
        lead: { findFirst: async query => { selected.push(query); return lead; } },
      }),
      telegramDelivery: { updateMany: async query => { updates.push(query.data.status); } },
    } },
  });
  const fetchMock = context.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true, result: { message_id: 1 } }));
  await publishNextTelegramLead();
  lead.accessMode = 'CONTACT';
  speechEnabled = false;
  await publishNextTelegramLead();

  const [publicCall, closedCall] = fetchMock.mock.calls.map(call => call.arguments);
  assert.match(publicCall[0], /\/sendPhoto$/);
  assert.deepEqual(Buffer.from(await publicCall[1].body.get('photo').arrayBuffer()), PNG);
  assert.match(publicCall[1].body.get('caption'), /Публика принимает участие\.$/);
  const publicButtons = JSON.parse(publicCall[1].body.get('reply_markup')).inline_keyboard;
  assert.equal(publicButtons.length, 1);
  assert.equal(publicButtons[0][0].text, 'В приложение');
  assert.equal(publicButtons[0][0].icon_custom_emoji_id, '5368324170671202286');
  assert.equal(publicButtons[0][1].text, '🔊 Озвучка');
  assert.match(closedCall[0], /\/sendMessage$/);
  const closedMessage = JSON.parse(closedCall[1].body);
  assert.match(closedMessage.text, /Публика принимает участие\.$/);
  assert.equal(closedMessage.reply_markup.inline_keyboard[0].length, 1);
  assert.equal(closedMessage.reply_markup.inline_keyboard[0][0].text, 'Контакт в приложении');
  assert.equal(selected[0].select.media.where.ready, true);
  assert.equal(selected[0].select.media.orderBy.position, 'asc');
  assert.deepEqual(selected[0].where.AND[0].categoryId, { in: ['crime'] });
  assert.deepEqual(selected[0].where.AND[0].createdAt, { gte: new Date(rule.since) });
  assert.deepEqual(updates, ['SENT', 'SENT']);
  revision = 'v2';
  await publishNextTelegramLead();
  assert.equal(fetchMock.mock.callCount(), 2);
});

test('проверка и отправка используют прокси Telegram, а повтор разрешён только после определённого отказа подключения', async context => {
  const previous = process.env.TELEGRAM_PROXY_URL;
  process.env.TELEGRAM_PROXY_URL = 'http://user:proxy-secret@proxy.example:8080';
  context.after(() => {
    if (previous === undefined) delete process.env.TELEGRAM_PROXY_URL;
    else process.env.TELEGRAM_PROXY_URL = previous;
  });
  const direct = context.mock.method(globalThis, 'fetch', async () => { throw new Error('Включён прокси Telegram'); });
  const calls = [];
  const results = {
    getMe: { id: 123, username: 'smart_leads_bot' },
    getChat: { title: 'Новости 24', type: 'channel' },
    getChatMember: { status: 'administrator', can_post_messages: true },
    sendMessage: { message_id: 1 },
    sendPhoto: { message_id: 2 },
  };
  let failure;
  const telegramHttp = loadTs('src/lib/auth/telegram-http.ts', {
    'server-only': {},
    undici: {
      FormData,
      ProxyAgent: class {
        constructor(options) { this.options = options; }
      },
      fetch: async (url, options) => {
        calls.push({ url, options });
        if (failure) throw new TypeError('Запрос завершился ошибкой', { cause: failure });
        const method = new URL(url).pathname.split('/').at(-1);
        return Response.json({ ok: true, result: results[method] });
      },
    },
  });
  const publishing = loadPublishing(telegramHttp);

  assert.equal((await publishing.checkTelegramPublicationAccess(token, chatId)).chatTitle, 'Новости 24');
  await publishing.sendTelegramPublication(token, chatId, 'Текст лида');
  const message = publishing.telegramPublicationMessage({
    id: 'public-id', title: 'Открылась выставка', rawText: 'Короткая новость.', city: '',
    accessMode: 'PUBLIC', publicationTheme: 'news', category: { name: 'Культура', theme: 'news' },
  }, origin);
  await publishing.sendTelegramPublication(token, chatId, message, new Blob([PNG], { type: 'image/png' }));
  assert.deepEqual(calls.map(call => call.url), Object.keys(results).map(method => `https://api.telegram.org/bot${token}/${method}`));
  const dispatcher = calls[0].options.dispatcher;
  assert.equal(dispatcher.options.uri, 'http://proxy.example:8080');
  assert.equal(dispatcher.options.token, 'Basic ' + Buffer.from('user:proxy-secret').toString('base64'));
  assert.ok(calls.every(call => call.options.dispatcher === dispatcher && call.options.redirect === 'error'));
  assert.equal(JSON.parse(calls.at(-2).options.body).chat_id, chatId);
  assert.equal(calls.at(-1).options.body.get('chat_id'), chatId);

  failure = Object.assign(new Error('Proxy response (407) !== 200 when HTTP Tunneling'), { code: 'UND_ERR_ABORTED' });
  await assert.rejects(publishing.sendTelegramPublication(token, chatId, 'Текст лида'), error => {
    assert.match(error.message, /через прокси/);
    return error.retryAfterSeconds === 60;
  });
  failure = Object.assign(new Error(`Разрыв соединения с ${token} и proxy-secret`), { code: 'UND_ERR_SOCKET' });
  await assert.rejects(publishing.sendTelegramPublication(token, chatId, 'Текст лида'), error => {
    assert.doesNotMatch(error.message, /proxy-secret|123456789/);
    return error.retryAfterSeconds === null;
  });
  assert.equal(direct.mock.callCount(), 0);
});

test('ручные проверка и пробная отправка работают при выключенной автопубликации', async () => {
  let sent = 0;
  const { GET, POST } = loadTs('src/app/api/admin/telegram-publishing/route.ts', {
    'next/server': { NextResponse: Response },
    '@/lib/auth/admin-guard': { adminGuard: async () => null },
    '@/lib/instance-config': { readTelegramPublishingConfig: async () => ({ token, chatId, enabled: false }) },
    '@/lib/messenger-publication': routing,
    '@/lib/prisma': { prisma: { setting: { findMany: async () => [] }, telegramDelivery: { findFirst: async () => null } } },
    '@/lib/same-app-origin': { isSameAppOrigin: () => true },
    '@/lib/telegram-publishing-settings': settings,
    '@/lib/telegram-bot-publishing': {
      TelegramPublishError,
      checkTelegramPublicationAccess: async () => ({ botUsername: 'smart_leads_bot', chatTitle: 'Новости 24' }),
      sendTelegramPublication: async (actualToken, actualChatId, message) => {
        sent++;
        assert.equal(actualToken, token);
        assert.equal(actualChatId, chatId);
        assert.match(message, /пробное сообщение/);
      },
    },
  });

  const diagnostics = await (await GET()).json();
  assert.equal(diagnostics.enabled, false);
  assert.equal(diagnostics.connection.ok, true);
  assert.match(diagnostics.connection.message, /Новости 24/);
  assert.equal(diagnostics.last, null);
  assert.equal(sent, 0);
  assert.deepEqual(await (await POST(new Request(origin))).json(), { ok: true });
  assert.equal(sent, 1);
});

test('рубрики Telegram сохраняются независимо от MAX и требуют подтверждения после смены темы', async () => {
  const topic = themes.APPLICATION_THEME_SETTING_KEY;
  const revision = routing.publicationThemeRevisionKey;
  const maxKey = routing.publicationRuleKey('max');
  const rows = new Map([[topic, 'news'], [revision, 'one'], [maxKey, 'настройки MAX']]);
  const categoryRows = [{ id: 'crime', name: 'Криминал', theme: 'news' }, { id: 'delivery', name: 'Перевозки', theme: 'orders' }];
  const prisma = {
    $executeRaw: async () => {},
    $transaction: operation => operation(prisma),
    setting: {
      findMany: async ({ where }) => where.key.in.filter(key => rows.has(key)).map(key => ({ key, value: rows.get(key) })),
      upsert: async ({ where, create }) => rows.set(where.key, create.value),
    },
    category: {
      findMany: async ({ where }) => categoryRows.filter(row => row.theme === where.theme),
      count: async ({ where }) => categoryRows.filter(row => row.theme === where.theme && where.id.in.includes(row.id)).length,
    },
  };
  const { GET, POST } = loadTs('src/app/api/admin/publication-routing/route.ts', {
    'next/server': { NextResponse: Response },
    '@/lib/auth/admin-guard': { adminGuard: async () => null },
    '@/lib/bounded-json': loadTs('src/lib/bounded-json.ts', {}),
    '@/lib/instance-config': { readTelegramPublishingConfig: async () => ({ token, chatId, enabled: true, themes: ['news'] }) },
    '@/lib/messenger-publication': routing,
    '@/lib/prisma': { prisma },
    '@/lib/same-app-origin': { isSameAppOrigin: () => true },
    '@/lib/telegram-publishing-settings': settings,
  });
  const request = body => new Request(`${origin}/api/admin/publication-routing?messenger=telegram`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const get = () => GET(new Request(`${origin}/api/admin/publication-routing?messenger=telegram`)).then(response => response.json());
  const input = { theme: 'news', revision: 'one', mode: 'selected', categoryIds: ['crime'], enabled: true, chatId };
  assert.equal((await POST(request({ ...input, categoryIds: ['delivery'] }))).status, 409);
  const saved = await POST(request(input));
  assert.equal(saved.status, 200);
  const { rule } = await saved.json();
  assert.deepEqual(rule.categoryIds, ['crime']);
  assert.equal(rows.get(maxKey), 'настройки MAX');
  assert.equal((await get()).paused, false);

  rows.set(topic, 'orders');
  rows.set(revision, 'two');
  assert.equal((await POST(request(input))).status, 409);
  assert.deepEqual((await get()).categories.map(row => row.id), ['delivery']);
  assert.equal((await get()).paused, true);
  rows.set(topic, 'news');
  rows.set(revision, 'three');
  assert.equal((await get()).rule, null);
  assert.equal(routing.publicationRuleWhere({ ...rule, mode: 'all' }).categoryId, undefined);
  assert.deepEqual(routing.publicationRuleWhere({ ...rule, categoryIds: [] }).categoryId, { in: [] });
});
