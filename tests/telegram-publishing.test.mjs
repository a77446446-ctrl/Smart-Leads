import assert from 'node:assert/strict';
import test from 'node:test';
import { loadTs } from './helpers/load-ts.mjs';
import * as themes from '../src/lib/application-theme.ts';
import * as leadContent from '../src/lib/lead-content.ts';
import * as leadLocation from '../src/lib/lead-location.ts';
import * as contacts from '../src/lib/redact-contact.ts';

const settings = loadTs('src/lib/telegram-publishing-settings.ts', { '@/lib/application-theme': themes });
const loadPublishing = telegramHttp => loadTs('src/lib/telegram-bot-publishing.ts', {
  'server-only': {},
  '@/lib/auth/telegram-http': telegramHttp,
  '@/lib/lead-content': leadContent,
  '@/lib/lead-location': leadLocation,
  '@/lib/redact-contact': contacts,
  '@/lib/telegram-publishing-settings': settings,
});
const { checkTelegramPublicationAccess, sendTelegramPublication, telegramPublicationMessage, TelegramPublishError } = loadPublishing(
  loadTs('src/lib/auth/telegram-http.ts', { 'server-only': {} }),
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
  assert.match(message.text, /Полный текст доступен в Smart Leads/);
  assert.ok(message.text.length <= 4096);
  assert.equal(message.button.url, `${origin}/dashboard?lead=public-id`);

  const news = telegramPublicationMessage({ ...lead, title: 'Открылась выставка', rawText: 'Открылась выставка\nПублика принимает участие.', accessMode: 'PUBLIC', publicationTheme: 'news' }, origin);
  assert.equal(news.button.text, 'Открыть новость');
  assert.equal(news.text.match(/Открылась выставка/g)?.length, 1);
  assert.match(news.text, /Публика принимает участие/);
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
  };
  let failure;
  const telegramHttp = loadTs('src/lib/auth/telegram-http.ts', {
    'server-only': {},
    undici: {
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
  assert.deepEqual(calls.map(call => call.url), Object.keys(results).map(method => `https://api.telegram.org/bot${token}/${method}`));
  const dispatcher = calls[0].options.dispatcher;
  assert.equal(dispatcher.options.uri, 'http://proxy.example:8080');
  assert.equal(dispatcher.options.token, 'Basic ' + Buffer.from('user:proxy-secret').toString('base64'));
  assert.ok(calls.every(call => call.options.dispatcher === dispatcher && call.options.redirect === 'error'));
  assert.equal(JSON.parse(calls.at(-1).options.body).chat_id, chatId);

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
    '@/lib/prisma': { prisma: { telegramDelivery: { findFirst: async () => null } } },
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
